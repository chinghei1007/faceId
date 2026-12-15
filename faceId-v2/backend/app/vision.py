import hashlib, json, math
from dataclasses import dataclass
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps, ImageFilter
from .config import settings

try:
    import cv2
except ImportError:
    cv2 = None

try:
    from pillow_heif import register_heif_opener

    register_heif_opener()
except ImportError:
    pass

@dataclass
class DetectedFace:
    bbox: list[float]
    confidence: float
    quality: float
    embedding: list[float]

class FaceProvider:
    def detect_and_embed(self, image: Image.Image) -> list[DetectedFace]: raise NotImplementedError

class MockProvider(FaceProvider):
    """Deterministic local face scan with lightweight, model-free embeddings."""
    def __init__(self):
        self.cascade = None
        if cv2 is not None:
            cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
            candidate = cv2.CascadeClassifier(cascade_path)
            if not candidate.empty(): self.cascade = candidate

    @staticmethod
    def _embedding(image, bbox):
        x1,y1,x2,y2=[int(round(value)) for value in bbox]
        crop=image.crop((max(0,x1),max(0,y1),min(image.width,x2),min(image.height,y2))).convert("L").resize((16,16))
        base=np.asarray(crop,dtype=np.float32).reshape(-1)/255.0
        edges=np.asarray(crop.filter(ImageFilter.FIND_EDGES),dtype=np.float32).reshape(-1)/255.0
        vec=np.concatenate([base,edges]); vec-=vec.mean(); vec/=np.linalg.norm(vec)+1e-8
        return vec.tolist()

    def detect_and_embed(self, image):
        w, h = image.size
        if self.cascade is None or min(w,h)<settings.min_face_size: return []
        scale=min(1.0,1600/max(w,h))
        scan=image if scale==1 else image.resize((max(1,round(w*scale)),max(1,round(h*scale))))
        gray=cv2.cvtColor(np.asarray(scan),cv2.COLOR_RGB2GRAY)
        gray=cv2.equalizeHist(gray)
        minimum=max(16,round(settings.min_face_size*scale*.5))
        boxes,rejects,weights=self.cascade.detectMultiScale3(
            gray,scaleFactor=1.08,minNeighbors=3,minSize=(minimum,minimum),outputRejectLevels=True
        )
        output=[]
        for box,weight in zip(boxes,weights):
            x,y,bw,bh=[float(value)/scale for value in box]
            bbox=[x,y,min(float(w),x+bw),min(float(h),y+bh)]
            crop=np.asarray(image.crop(tuple(bbox)).convert("L"),dtype=np.uint8)
            sharp=float(cv2.Laplacian(crop,cv2.CV_64F).var()) if crop.size else 0.0
            quality=float(max(.15,min(1.0,math.log1p(sharp)/7.0)))
            confidence=float(.72+.25/(1+math.exp(-float(weight))))
            output.append(DetectedFace(bbox,confidence,quality,self._embedding(image,bbox)))
        return sorted(output,key=lambda face:(face.bbox[1],face.bbox[0]))

class InsightFaceProvider(FaceProvider):
    def __init__(self):
        from insightface.app import FaceAnalysis
        self.app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"])
        self.app.prepare(ctx_id=0, det_size=(640, 640))
    def detect_and_embed(self, image):
        faces = self.app.get(np.asarray(image.convert("RGB"))[:, :, ::-1])
        output=[]
        for face in faces:
            x1,y1,x2,y2 = [float(x) for x in face.bbox]
            crop = image.crop((max(0,x1),max(0,y1),min(image.width,x2),min(image.height,y2))).convert("L")
            sharp = np.asarray(crop.filter(ImageFilter.FIND_EDGES), dtype=np.float32).var()
            quality = float(max(0, min(1, math.log1p(sharp) / 8)))
            emb = np.asarray(face.embedding, dtype=np.float32); emb /= np.linalg.norm(emb) + 1e-8
            output.append(DetectedFace([x1,y1,x2,y2], float(face.det_score), quality, emb.tolist()))
        return output

def get_provider():
    if settings.model_provider.lower() == "insightface":
        try: return InsightFaceProvider()
        except Exception: return MockProvider()
    return MockProvider()

def load_image(path: Path) -> Image.Image:
    return ImageOps.exif_transpose(Image.open(path)).convert("RGB")

def image_hash(path: Path) -> str:
    h=hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda:f.read(1024*1024), b""): h.update(block)
    return h.hexdigest()

def safe_json(value): return json.dumps(value, separators=(",", ":"))
