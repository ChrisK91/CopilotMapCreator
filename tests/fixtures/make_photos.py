"""Writes test photos with GPS and time in EXIF: a two-day trip Berlin → (on the way) → Prague → Vienna."""
import io, os, sys, piexif
from PIL import Image, ImageDraw
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
def deg(v):
    v = abs(v); d = int(v); m = int((v - d) * 60); s = round(((v - d) * 60 - m) * 60 * 100)
    return ((d, 1), (m, 1), (s, 100))
shots = [
    ("berlin1", 52.520, 13.405, "2026:06:13 09:05:00", "+02:00", "#e4572e"),
    ("berlin2", 52.516, 13.377, "2026:06:13 10:40:00", "+02:00", "#2563eb"),
    ("berlin3", 52.507, 13.390, "2026:06:13 11:55:00", "+02:00", "#2a9d4b"),
    ("onway",   51.340, 12.375, "2026:06:13 13:10:00", "+02:00", "#8b5cf6"),
    ("prague1", 50.087, 14.421, "2026:06:13 15:30:00", "+02:00", "#f59e0b"),
    ("prague2", 50.086, 14.411, "2026:06:13 17:45:00", "+02:00", "#0891b2"),
    ("vienna1", 48.208, 16.373, "2026:06:14 12:20:00", "+02:00", "#db2777"),
    ("vienna2", 48.203, 16.369, "2026:06:14 15:00:00", "+02:00", "#16a34a"),
]
for name, lat, lng, when, offset, color in shots:
    im = Image.new("RGB", (640, 480), color); ImageDraw.Draw(im).ellipse((220, 140, 420, 340), fill="white")
    exif = {"0th": {}, "Exif": {piexif.ExifIFD.DateTimeOriginal: when.encode(), piexif.ExifIFD.OffsetTimeOriginal: offset.encode()},
            "GPS": {piexif.GPSIFD.GPSLatitudeRef: b"N" if lat >= 0 else b"S", piexif.GPSIFD.GPSLatitude: deg(lat),
                    piexif.GPSIFD.GPSLongitudeRef: b"E" if lng >= 0 else b"W", piexif.GPSIFD.GPSLongitude: deg(lng)}}
    im.save(f"{out}/{name}.jpg", exif=piexif.dump(exif))
# Two photos without location (as after a messenger).
for i in range(2):
    Image.new("RGB", (320, 240), "#999").save(f"{out}/nogps{i}.jpg")
print("ok")
