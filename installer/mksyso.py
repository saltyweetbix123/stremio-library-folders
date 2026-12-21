"""Builds rsrc_windows_amd64.syso: a COFF object holding the app icon and an asInvoker manifest,
which the Go linker places into the .exe's resources."""
import struct
import sys

ico_path, out_path = sys.argv[1], sys.argv[2]

MANIFEST = b'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="LibraryFoldersForStremio" version="1.0.0.0"/>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security>
  </trustInfo>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings><dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware></windowsSettings>
  </application>
</assembly>
'''

# --- read the .ico ---
ico = open(ico_path, 'rb').read()
_, kind, count = struct.unpack_from('<HHH', ico, 0)
assert kind == 1
images, group = [], struct.pack('<HHH', 0, 1, count)
for i in range(count):
    w, h, colors, _, planes, bits, size, offset = struct.unpack_from('<BBBBHHII', ico, 6 + 16 * i)
    images.append(ico[offset:offset + size])
    group += struct.pack('<BBBBHHIH', w, h, colors, 0, planes, bits, size, i + 1)

# resources: {type: [(id, data)]}
resources = {3: [(i + 1, img) for i, img in enumerate(images)], 14: [(1, group)], 24: [(1, MANIFEST)]}
LANG = 0x0409

# --- lay out the resource section ---
types = sorted(resources)
def dir_size(entries): return 16 + 8 * entries
offset = dir_size(len(types))
type_dirs = {}
for t in types:
    type_dirs[t] = offset
    offset += dir_size(len(resources[t]))
name_dirs = {}
for t in types:
    for rid, _ in resources[t]:
        name_dirs[(t, rid)] = offset
        offset += dir_size(1)
data_entries = {}
for t in types:
    for rid, _ in resources[t]:
        data_entries[(t, rid)] = offset
        offset += 16
data_offsets = {}
for t in types:
    for rid, data in resources[t]:
        offset = (offset + 7) & ~7
        data_offsets[(t, rid)] = offset
        offset += len(data)
section = bytearray(offset)

def put_dir(at, entries):
    struct.pack_into('<IIHHHH', section, at, 0, 0, 0, 0, 0, len(entries))
    for i, (ident, target) in enumerate(entries):
        struct.pack_into('<II', section, at + 16 + 8 * i, ident, target)

put_dir(0, [(t, 0x80000000 | type_dirs[t]) for t in types])
relocations = []
for t in types:
    put_dir(type_dirs[t], [(rid, 0x80000000 | name_dirs[(t, rid)]) for rid, _ in resources[t]])
    for rid, data in resources[t]:
        put_dir(name_dirs[(t, rid)], [(LANG, data_entries[(t, rid)])])
        entry = data_entries[(t, rid)]
        struct.pack_into('<IIII', section, entry, data_offsets[(t, rid)], len(data), 0, 0)
        relocations.append(entry)  # OffsetToData needs the section's RVA added
        section[data_offsets[(t, rid)]:data_offsets[(t, rid)] + len(data)] = data

# --- write the COFF object ---
header_size, section_header_size = 20, 40
raw_at = header_size + section_header_size
reloc_at = raw_at + len(section)
symbols_at = reloc_at + 10 * len(relocations)
out = bytearray()
out += struct.pack('<HHIIIHH', 0x8664, 1, 0, symbols_at, 1, 0, 0)
out += struct.pack('<8sIIIIIIHHI', b'.rsrc', 0, 0, len(section), raw_at, reloc_at, 0, len(relocations), 0, 0x40000040)
out += section
for at in relocations:
    out += struct.pack('<IIH', at, 0, 3)  # IMAGE_REL_AMD64_ADDR32NB against symbol 0 (.rsrc)
out += struct.pack('<8sIhHBB', b'.rsrc', 0, 1, 0, 3, 0)
out += struct.pack('<I', 4)  # empty string table
open(out_path, 'wb').write(out)
print('wrote', out_path, len(out), 'bytes,', count, 'icon sizes')
