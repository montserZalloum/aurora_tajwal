from __future__ import annotations

from io import BytesIO
from pathlib import Path
import re
from zipfile import ZipFile

from PIL import Image, ImageDraw

RUN = Path(__file__).resolve().parents[1]

# The full-page capture includes the logged-in operator in the chrome/sidebar.
# Keep the business pane and remove the global user display and footer.
for path in (RUN / "screenshots").glob("*.png"):
    with Image.open(path) as image:
        if image.width >= 1400:
            image.crop((0, 65, 1190, min(image.height - 30, 870))).save(path)

# Trace frames keep their original dimensions for replay. Mask the shell and,
# in the T-1 grid, the person column; direct outcome shots retain the QA alias.
for path in (RUN / "traces").glob("*.zip"):
    replacement = path.with_suffix(".redacted.zip")
    with ZipFile(path) as source, ZipFile(replacement, "w") as target:
        for item in source.infolist():
            content = source.read(item.filename)
            if item.filename == "trace.trace":
                content = re.sub(rb"[\xd8-\xdb][\x80-\xbf]+(?:[\xd8-\xdb][\x80-\xbf]+|\s)*", b"[redacted]", content)
            elif item.filename.endswith((".jpeg", ".jpg", ".png")):
                image = Image.open(BytesIO(content)).convert("RGB")
                draw = ImageDraw.Draw(image)
                draw.rectangle((0, 0, image.width, 35), fill="black")
                draw.rectangle((660, 0, image.width, image.height), fill="black")
                draw.rectangle((0, 486, image.width, image.height), fill="black")
                if path.name.startswith("b2-"):
                    draw.rectangle((500, 305, 659, 460), fill="black")
                buffer = BytesIO()
                image.save(buffer, format="JPEG", quality=83)
                content = buffer.getvalue()
            target.writestr(item, content)
    replacement.replace(path)
