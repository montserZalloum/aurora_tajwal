#!/usr/bin/env python3
"""Opaque redaction of identity-bearing UI regions in baseline evidence screenshots."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / "screenshots"
BOXES = {
    "e-3": [(655, 120, 985, 169), (865, 380, 1168, 455), (865, 580, 1168, 625)],
    "t-4": [(890, 245, 1178, 310)],
    "p-4": [(390, 200, 1179, 275), (390, 276, 1180, 330), (390, 340, 1180, 395), (500, 335, 840, 368), (585, 445, 855, 530), (500, 515, 840, 550), (585, 602, 855, 690)],
    "p-12": [(980, 320, 1180, 365)],
    "p-10": [(255, 170, 370, 250), (1030, 390, 1180, 890)],
}

def main():
    changed = []
    for path in sorted(ROOT.glob("AR*.png")):
        family = next((key for key in BOXES if f"-{key}-" in path.name), None)
        if family is None:
            continue
        match = __import__('re').match(r'AR(\d{2})-', path.name)
        stage_number = int(match.group(1)) if match else 0
        if family == 'p-4' and stage_number >= 78:
            continue
        with Image.open(path) as src:
            image = src.convert("RGB")
            draw = ImageDraw.Draw(image)
            for x1, y1, x2, y2 in BOXES[family]:
                draw.rectangle((x1, y1, min(x2, image.width - 1), min(y2, image.height - 1)), fill=(72, 80, 92))
            image.save(path, format="PNG", optimize=True)
        path.chmod(0o600)
        changed.append(path.name)
    print(f"redacted {len(changed)} screenshots")

if __name__ == "__main__":
    main()
