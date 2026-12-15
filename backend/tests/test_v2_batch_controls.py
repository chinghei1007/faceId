from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db import Base, Face, JobEvent, Photo, ProcessingJob
from app.main import app, db
from app.vision import MockProvider


def test_mock_provider_returns_separate_deterministic_faces():
    class FakeCascade:
        def detectMultiScale3(self, *_args, **_kwargs):
            return np.array([[12, 18, 40, 40], [82, 32, 34, 34]]), np.array([1, 1]), np.array([2.5, 1.5])

    provider = MockProvider()
    provider.cascade = FakeCascade()
    image = Image.fromarray(np.tile(np.arange(160, dtype=np.uint8), (120, 1)))
    image = image.convert("RGB")
    first = provider.detect_and_embed(image)
    second = provider.detect_and_embed(image)
    assert len(first) == 2
    assert [face.bbox for face in first] == [face.bbox for face in second]
    assert all(len(face.embedding) == 512 for face in first)
    assert first[0].embedding != first[1].embedding


def test_batch_and_photo_controls_are_reversible_and_source_safe(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path/'batch.db'}")
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, expire_on_commit=False)
    source = tmp_path / "source"
    source.mkdir()
    original = source / "group.jpg"
    Image.new("RGB", (200, 120), (70, 80, 90)).save(original)
    thumb = tmp_path / "thumb.jpg"
    medium = tmp_path / "medium.jpg"
    crop = tmp_path / "crop.jpg"
    for path in (thumb, medium, crop):
        path.write_bytes(b"generated")

    with Session() as session:
        job = ProcessingJob(source_dir=str(source), batch_key=str(source), status="running", stage="processing", total=1)
        session.add(job)
        session.flush()
        session.add(JobEvent(job_id=job.id, status="running", stage="processing"))
        photo = Photo(path=str(original), sha256="a" * 64, width=200, height=120, status="processed", batch_key=str(source), thumb_path=str(thumb), medium_path=str(medium))
        session.add(photo)
        session.flush()
        session.add(Face(photo_id=photo.id, bbox_json="[10,10,60,60]", crop_path=str(crop)))
        session.commit()
        job_id, photo_id = job.id, photo.id

    def override_db():
        session = Session()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[db] = override_db
    try:
        client = TestClient(app)
        assert len(client.get("/api/photos").json()) == 1
        assert client.patch(f"/api/photos/{photo_id}/enabled", json={"enabled": False}).json()["disabled"] is True
        assert client.get("/api/photos").json() == []
        assert client.post(f"/api/jobs/{job_id}/enable").json()["enabled"] is True
        assert client.post(f"/api/jobs/{job_id}/disable").json()["enabled"] is False
        assert client.post(f"/api/jobs/{job_id}/stop").json()["stop_requested"] is True
        with Session() as session:
            job = session.get(ProcessingJob, job_id)
            assert job.cancel_requested is True
            job.status = "stopped"
            session.commit()
        response = client.delete(f"/api/jobs/{job_id}")
        assert response.status_code == 200
        assert response.json()["source_preserved"] is True
        assert original.exists()
        assert not thumb.exists() and not medium.exists() and not crop.exists()
        with Session() as session:
            assert session.get(Photo, photo_id) is None
            assert session.get(ProcessingJob, job_id) is None
    finally:
        app.dependency_overrides.clear()
