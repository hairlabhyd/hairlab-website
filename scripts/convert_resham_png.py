#!/usr/bin/env python3
"""Convert the generated JPEG-as-png into a true PNG file and verify."""
from PIL import Image
import os

src = '/home/z/my-project/download/resham-box-mockup.png'

im = Image.open(src)
if im.mode != 'RGBA':
    # Keep RGB for PNG (no transparency needed for this mockup)
    im = im.convert('RGB')

# Save as true PNG (overwrites the JPEG-as-png file)
im.save(src, 'PNG')

# Verify
im2 = Image.open(src)
size_bytes = os.path.getsize(src)
print(f"Final format: {im2.format}")
print(f"Dimensions: {im2.size}")
print(f"Mode: {im2.mode}")
print(f"File size: {size_bytes} bytes ({size_bytes/1024:.1f} KB)")
print(f"Valid PNG: {size_bytes > 50*1024 and im2.format == 'PNG'}")
