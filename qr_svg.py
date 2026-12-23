"""Minimal zero-dependency ISO/IEC 18004 QR Code (Byte mode, ECC-L, versions 1-6) SVG generator.

Supports up to 134 UTF-8 bytes (more than enough for team invite URLs like
https://preview.tashan.ac.cn/quota/?team=TS-654DD5FA ~ 51 bytes).
"""
from __future__ import annotations

# GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_gen_poly(degree: int) -> list[int]:
    poly = [1]
    for i in range(degree):
        next_poly = [0] * (len(poly) + 1)
        factor = _GF_EXP[i]
        for j, coef in enumerate(poly):
            next_poly[j] ^= coef
            next_poly[j + 1] ^= _gf_mul(coef, factor)
        poly = next_poly
    return poly


def _rs_encode(data: list[int], ec_count: int) -> list[int]:
    gen = _rs_gen_poly(ec_count)
    rem = [0] * ec_count
    for b in data:
        factor = b ^ rem[0]
        rem = rem[1:] + [0]
        if factor != 0:
            for i in range(ec_count):
                rem[i] ^= _gf_mul(gen[i + 1], factor)
    return rem


# Version specs for ECC-L: (version, size, data_codewords, ec_per_block, blocks, align_centers)
_VERSION_SPECS = [
    (1, 21, 19, 7, 1, []),
    (2, 25, 34, 10, 1, [6, 18]),
    (3, 29, 55, 15, 1, [6, 22]),
    (4, 33, 80, 20, 1, [6, 26]),
    (5, 37, 108, 26, 1, [6, 30]),
    (6, 41, 136, 18, 2, [6, 34]),
]


def _pick_version(payload_len: int):
    # Byte mode header: 4 bits mode (0100) + 8 bits len (for v1-v9) + payload*8 + up to 4 bits terminator
    for spec in _VERSION_SPECS:
        ver, size, data_cw, ec_cw, blocks, aligns = spec
        if payload_len <= data_cw - 2:
            return spec
    raise ValueError(f"QR payload too long ({payload_len} bytes, max 134)")


def _make_codewords(payload: bytes, data_cw: int, ec_per_block: int, blocks: int) -> list[int]:
    bits: list[int] = []

    def push_bits(val: int, length: int) -> None:
        for i in range(length - 1, -1, -1):
            bits.append((val >> i) & 1)

    push_bits(0b0100, 4)  # Byte mode
    push_bits(len(payload), 8)
    for b in payload:
        push_bits(b, 8)
    # Terminator (up to 4 zero bits)
    max_bits = data_cw * 8
    term = min(4, max_bits - len(bits))
    push_bits(0, term)
    # Pad to byte boundary
    while len(bits) % 8 != 0:
        bits.append(0)
    data = []
    for i in range(0, len(bits), 8):
        byte = 0
        for b in bits[i : i + 8]:
            byte = (byte << 1) | b
        data.append(byte)
    pad_bytes = (0xEC, 0x11)
    pi = 0
    while len(data) < data_cw:
        data.append(pad_bytes[pi & 1])
        pi += 1

    # Split into blocks and interleave (for v1-v6 ECC-L all blocks have equal size!)
    blk_len = data_cw // blocks
    data_blocks = [data[i * blk_len : (i + 1) * blk_len] for i in range(blocks)]
    ec_blocks = [_rs_encode(b, ec_per_block) for b in data_blocks]

    out: list[int] = []
    for i in range(blk_len):
        for b in data_blocks:
            out.append(b[i])
    for i in range(ec_per_block):
        for eb in ec_blocks:
            out.append(eb[i])
    return out


def _format_bits(mask: int) -> int:
    # ECC-L indicator = 0b01
    data = (0b01 << 3) | mask
    rem = data
    for _ in range(10):
        rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    bits = ((data << 10) | rem) ^ 0x5412
    return bits


def encode_qr_matrix(text: str) -> list[list[int]]:
    payload = text.encode("utf-8")
    ver, size, data_cw, ec_per_block, blocks, aligns = _pick_version(len(payload))
    codewords = _make_codewords(payload, data_cw, ec_per_block, blocks)

    # -1 = empty, 0 = white, 1 = black
    grid = [[-1] * size for _ in range(size)]
    is_func = [[False] * size for _ in range(size)]

    def set_func(r: int, c: int, val: int) -> None:
        grid[r][c] = val
        is_func[r][c] = True

    def place_finder(top: int, left: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = top + dr, left + dc
                if 0 <= r < size and 0 <= c < size:
                    in_outer = 0 <= dr <= 6 and 0 <= dc <= 6
                    on_border = dr in (0, 6) or dc in (0, 6)
                    in_core = 2 <= dr <= 4 and 2 <= dc <= 4
                    set_func(r, c, 1 if (in_outer and (on_border or in_core)) else 0)

    place_finder(0, 0)
    place_finder(0, size - 7)
    place_finder(size - 7, 0)

    # Timing patterns
    for i in range(8, size - 8):
        bit = 1 if i % 2 == 0 else 0
        set_func(6, i, bit)
        set_func(i, 6, bit)

    # Alignment patterns
    for r0 in aligns:
        for c0 in aligns:
            if is_func[r0][c0]:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    val = 1 if (abs(dr) == 2 or abs(dc) == 2 or (dr == 0 and dc == 0)) else 0
                    set_func(r0 + dr, c0 + dc, val)

    # Dark module
    set_func(size - 8, 8, 1)

    # Reserve format info areas
    for i in range(9):
        if not is_func[8][i]:
            set_func(8, i, 0)
        if not is_func[i][8]:
            set_func(i, 8, 0)
    for i in range(8):
        set_func(8, size - 1 - i, 0)
        set_func(size - 1 - i, 8, 0)

    # Place data bits in zigzag
    bit_stream: list[int] = []
    for cw in codewords:
        for i in range(7, -1, -1):
            bit_stream.append((cw >> i) & 1)

    bi = 0
    col = size - 1
    upward = True
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for dc in (0, -1):
                c = col + dc
                if not is_func[r][c]:
                    grid[r][c] = bit_stream[bi] if bi < len(bit_stream) else 0
                    bi += 1
        col -= 2
        upward = not upward

    # Evaluate masks 0..7 and pick lowest penalty
    def mask_cond(m: int, r: int, c: int) -> bool:
        if m == 0:
            return (r + c) % 2 == 0
        if m == 1:
            return r % 2 == 0
        if m == 2:
            return c % 3 == 0
        if m == 3:
            return (r + c) % 3 == 0
        if m == 4:
            return (r // 2 + c // 3) % 2 == 0
        if m == 5:
            return ((r * c) % 2 + (r * c) % 3) == 0
        if m == 6:
            return ((r * c) % 2 + (r * c) % 3) % 2 == 0
        return ((r + c) % 2 + (r * c) % 3) % 2 == 0

    def apply_mask(m: int) -> list[list[int]]:
        mat = [row[:] for row in grid]
        for r in range(size):
            for c in range(size):
                if not is_func[r][c] and mask_cond(m, r, c):
                    mat[r][c] ^= 1
        fb = _format_bits(m)
        # Format bits around top-left finder
        coords1 = [
            (8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8),
            (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8),
        ]
        coords2 = [
            (size - 1, 8), (size - 2, 8), (size - 3, 8), (size - 4, 8),
            (size - 5, 8), (size - 6, 8), (size - 7, 8),
            (8, size - 8), (8, size - 7), (8, size - 6), (8, size - 5),
            (8, size - 4), (8, size - 3), (8, size - 2), (8, size - 1),
        ]
        for i in range(15):
            bit = (fb >> (14 - i)) & 1
            r1, c1 = coords1[i]
            r2, c2 = coords2[i]
            mat[r1][c1] = bit
            mat[r2][c2] = bit
        return mat

    def penalty(mat: list[list[int]]) -> int:
        score = 0
        # Rule 1: runs of 5+
        for r in range(size):
            run = 1
            for c in range(1, size):
                if mat[r][c] == mat[r][c - 1]:
                    run += 1
                    if run == 5:
                        score += 3
                    elif run > 5:
                        score += 1
                else:
                    run = 1
        for c in range(size):
            run = 1
            for r in range(1, size):
                if mat[r][c] == mat[r - 1][c]:
                    run += 1
                    if run == 5:
                        score += 3
                    elif run > 5:
                        score += 1
                else:
                    run = 1
        # Rule 2: 2x2 blocks
        for r in range(size - 1):
            for c in range(size - 1):
                v = mat[r][c]
                if v == mat[r][c + 1] == mat[r + 1][c] == mat[r + 1][c + 1]:
                    score += 3
        return score

    best_mat = None
    best_pen = 10**9
    for m in range(8):
        cand = apply_mask(m)
        p = penalty(cand)
        if p < best_pen:
            best_pen = p
            best_mat = cand
    return best_mat  # type: ignore[return-value]


def render_qr_svg(text: str, module_px: int = 8, border: int = 4, fg: str = "#0F2A2D", bg: str = "#FFFFFF") -> str:
    mat = encode_qr_matrix(text)
    n = len(mat)
    total = (n + 2 * border) * module_px
    paths: list[str] = []
    for r, row in enumerate(mat):
        for c, val in enumerate(row):
            if val:
                x = (c + border) * module_px
                y = (r + border) * module_px
                paths.append(f"M{x},{y}h{module_px}v{module_px}h-{module_px}z")
    d = "".join(paths)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" '
        f'width="{total}" height="{total}" shape-rendering="crispEdges">'
        f'<rect width="100%" height="100%" fill="{bg}"/>'
        f'<path d="{d}" fill="{fg}"/>'
        f"</svg>"
    )
