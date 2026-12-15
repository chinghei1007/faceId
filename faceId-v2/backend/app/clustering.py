import json

import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import settings
from .db import Face, Person


def cosine_distance_matrix(embeddings):
    matrix = _normalise(np.asarray(embeddings, dtype=np.float32))
    return 1 - (matrix @ matrix.T)


def _normalise(matrix):
    if matrix.ndim == 1:
        return matrix / (np.linalg.norm(matrix) + 1e-8)
    return matrix / (np.linalg.norm(matrix, axis=1, keepdims=True) + 1e-8)


def _cluster_labels(embeddings):
    probabilities = np.ones(len(embeddings), dtype=np.float32)
    try:
        import hdbscan

        model = hdbscan.HDBSCAN(
            min_cluster_size=settings.cluster_min_size,
            metric="euclidean",
            cluster_selection_epsilon=settings.cluster_distance,
        )
        labels = model.fit_predict(embeddings)
        probabilities = getattr(model, "probabilities_", probabilities)
    except Exception:
        from sklearn.cluster import DBSCAN

        labels = DBSCAN(
            eps=settings.cluster_distance,
            min_samples=settings.cluster_min_size,
            metric="cosine",
        ).fit_predict(embeddings)
    return labels, probabilities


def cluster_faces(session: Session):
    faces = list(
        session.scalars(
            select(Face).where(
                Face.embedding_json.is_not(None),
                Face.ignored.is_(False),
                Face.pinned.is_(False),
            )
        )
    )
    if not faces:
        return 0

    embeddings = _normalise(
        np.asarray([json.loads(face.embedding_json) for face in faces], dtype=np.float32)
    )
    labels, probabilities = _cluster_labels(embeddings)
    existing_people = list(
        session.scalars(
            select(Person).where(
                Person.is_unknown.is_(False),
                Person.merged_into_id.is_(None),
            )
        )
    )
    next_number = (session.scalar(select(func.count(Person.id))) or 0) + 1
    available = {
        person.id: _normalise(np.asarray(json.loads(person.prototype_json), dtype=np.float32))
        for person in existing_people
        if person.prototype_json
    }
    used_person_ids = set()

    cluster_ids = sorted({int(label) for label in labels if label >= 0})
    for cluster_id in cluster_ids:
        member_indices = np.flatnonzero(labels == cluster_id)
        centroid = _normalise(embeddings[member_indices].mean(axis=0))
        candidates = [
            (float(centroid @ prototype), person_id)
            for person_id, prototype in available.items()
            if person_id not in used_person_ids
        ]
        best_score, best_person_id = max(candidates, default=(-1.0, None))
        person = session.get(Person, best_person_id) if best_score >= 0.72 else None
        if person is None:
            person = Person(
                public_id=f"person_{next_number:03d}",
                label=f"Person {next_number:03d}",
            )
            next_number += 1
            session.add(person)
            session.flush()
        person.prototype_json = json.dumps(centroid.tolist())
        available[person.id] = centroid
        used_person_ids.add(person.id)
        for index in member_indices:
            face = faces[index]
            face.person_id = person.id
            face.assignment_state = "automatic"
            face.cluster_probability = float(probabilities[index])
            face.similarity_score = float(np.clip(embeddings[index] @ centroid, -1, 1))

    for index in np.flatnonzero(labels < 0):
        face = faces[index]
        if face.person_id is not None:
            continue
        person = Person(
            public_id=f"person_{next_number:03d}",
            label=f"Person {next_number:03d}",
            prototype_json=face.embedding_json,
        )
        next_number += 1
        session.add(person)
        session.flush()
        face.person_id = person.id
        face.assignment_state = "needs_review"
        face.cluster_probability = 0.0
        face.similarity_score = 0.0
        available[person.id] = embeddings[index]

    session.commit()

    people = list(
        session.scalars(
            select(Person).where(
                Person.prototype_json.is_not(None),
                Person.is_unknown.is_(False),
                Person.merged_into_id.is_(None),
            )
        )
    )
    prototype_matrix = _normalise(
        np.asarray([json.loads(person.prototype_json) for person in people], dtype=np.float32)
    )
    similarities = embeddings @ prototype_matrix.T
    person_ids = np.asarray([person.id for person in people])

    for index, face in enumerate(faces):
        row = similarities[index].copy()
        row[person_ids == face.person_id] = -np.inf
        count = min(3, max(0, len(people) - 1))
        if count:
            best = np.argpartition(row, -count)[-count:]
            best = best[np.argsort(row[best])[::-1]]
            alternatives = [
                {
                    "person_id": people[position].id,
                    "label": people[position].label,
                    "similarity": round(float(row[position]), 4),
                }
                for position in best
            ]
        else:
            alternatives = []
        face.alternatives_json = json.dumps(alternatives)

    session.commit()
    return len(cluster_ids)
