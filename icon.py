# -*- coding: utf-8 -*-
"""迹序图标生成器
  python icon.py            → 生成正式图标 icon.png（trace 风格：轨迹式对勾）
  python icon.py candidates → 另生成三个候选风格 + 预览图 icon-preview.png
  python icon.py install X  → 把风格 X(trace|timeline|gradient|arrow) 应用为 icon.png
候选 timeline：竖向时间线（节点渐大 + 迷你对勾）
候选 gradient：轨迹对勾 + 三节点渐变色（浅蓝→品牌蓝→绿）
候选 arrow   ：对勾尾部箭头（追踪中）
"""
import zlib, struct, math, sys

S = 1024          # 超采样画布
OUT = 256         # 输出尺寸
MARGIN, RADIUS = 0.035, 0.225
C_TOP, C_BOT = (0x4c, 0x8b, 0xff), (0x1f, 0x49, 0xd6)
CORE_RATIO = 0.45

def clamp01(x): return max(0.0, min(1.0, x))

def rbox_sd(u, v):
    qx = abs(u - 0.5) - (0.5 - MARGIN - RADIUS)
    qy = abs(v - 0.5) - (0.5 - MARGIN - RADIUS)
    return math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - RADIUS

def seg_dist(px, py, a, b):
    ax, ay = a; bx, by = b
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

def bg_at(u, v):
    t = (u + v) / 2
    return [C_TOP[i] + (C_BOT[i] - C_TOP[i]) * t for i in range(3)]

# 各风格配置：segs=轨迹线段；nodes=[(x,y,r,fill)]，fill=None 表示圆心透出底色渐变
TIP = (0.70, 0.36)
STYLES = {
  # 正式图标：对勾即轨迹——折线为时间线，三个顶点为记录节点（白环+底色圆心），节点渐大
  'trace': {
    'segs': [((0.25, 0.51), (0.44, 0.70)), ((0.44, 0.70), (0.76, 0.33))],
    'stroke': 0.050,
    'nodes': [(0.25, 0.51, 0.068, None), (0.44, 0.70, 0.084, None), (0.76, 0.33, 0.100, None)],
  },
  'timeline': {
    'segs': [((0.40, 0.24), (0.40, 0.76)),
             ((0.53, 0.665), (0.585, 0.735)), ((0.585, 0.735), (0.72, 0.545))],  # 竖线 + 右下迷你对勾
    'stroke': 0.044,
    'nodes': [(0.40, 0.24, 0.052, None), (0.40, 0.415, 0.064, None),
              (0.40, 0.59, 0.076, None), (0.40, 0.76, 0.092, None)],
  },
  'gradient': {
    'segs': [((0.25, 0.51), (0.44, 0.70)), ((0.44, 0.70), (0.76, 0.33))],
    'stroke': 0.050,
    'nodes': [(0.25, 0.51, 0.068, (0xa5, 0xc9, 0xff)),
              (0.44, 0.70, 0.084, (0x4c, 0x8b, 0xff)),
              (0.76, 0.33, 0.100, (0x27, 0xc5, 0x8c))],  # 浅蓝 → 品牌蓝 → 绿
  },
  'arrow': {
    'segs': [((0.24, 0.52), (0.44, 0.71)), ((0.44, 0.71), TIP),
             # 箭头两撇（从尖端向后张开）
             (TIP, (0.595, 0.407)), (TIP, (0.681, 0.473))],
    'stroke': 0.050,
    'nodes': [(0.24, 0.52, 0.062, None), (0.44, 0.71, 0.078, None)],  # 尖端不再放节点
  },
}

def render(style, out=OUT, s=S):
    cfg = STYLES[style]
    ss = s // out
    buf = bytearray()
    for y in range(s):
        row = bytearray([0])
        for x in range(s):
            u, v = (x + 0.5) / s, (y + 0.5) / s
            cov_bg = clamp01(0.5 - rbox_sd(u, v) * s)
            dseg = min(seg_dist(u, v, a, b) for a, b in cfg['segs'])
            cov_stroke = clamp01(0.5 - (dseg - cfg['stroke']) * s)
            dn = [math.hypot(u - nx, v - ny) for nx, ny, _, _ in cfg['nodes']]
            cov_ann = clamp01(0.5 - (min(d - n[2] for d, n in zip(dn, cfg['nodes']))) * s)
            j = dn.index(min(dn))
            nx, ny, nr, fill = cfg['nodes'][j]
            cov_core = clamp01(0.5 - (dn[j] - nr * CORE_RATIO) * s)
            core_rgb = fill if fill else bg_at(u, v)
            white_mask = max(cov_stroke, cov_ann) * cov_bg
            bg = bg_at(u, v)
            px = [core_rgb[i] * cov_core + 255 * white_mask * (1 - cov_core) for i in range(3)]
            row += bytes([int(px[0]), int(px[1]), int(px[2]), int(255 * cov_bg)])
        buf += row
    # 降采样
    out_buf = bytearray()
    for y in range(out):
        row = bytearray([0])
        for x in range(out):
            r = g = b = a = n = 0
            for dy in range(ss):
                base = (y * ss + dy) * (s * 4 + 1) + 1 + (x * ss) * 4
                for dx in range(ss):
                    i = base + dx * 4
                    r += buf[i]; g += buf[i+1]; b += buf[i+2]; a += buf[i+3]; n += 1
            row += bytes((r//n, g//n, b//n, a//n))
        out_buf += row
    return out, out_buf

def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + \
        struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

def png_bytes(w, raw):
    return b'\x89PNG\r\n\x1a\n' \
        + chunk(b'IHDR', struct.pack('>IIBBBBB', w, w, 8, 6, 0, 0, 0)) \
        + chunk(b'IDAT', zlib.compress(bytes(raw), 9)) \
        + chunk(b'IEND', b'')

def write_icon(style, fname, out=OUT):
    w, raw = render(style, out=out)
    open(fname, 'wb').write(png_bytes(w, raw))
    print('written', fname, f'{out}x{out}')

# ---------- 预览图：三个候选并排 + 数字角标 ----------
DIGITS = {
  '1': ["010", "110", "010", "010", "111"],
  '2': ["110", "001", "010", "100", "111"],
  '3': ["110", "001", "010", "001", "110"],
}
def make_preview():
    size, card, gap, margin = 128, 156, 26, 18
    label_h = 26
    W = margin * 2 + card * 3 + gap * 2
    H = margin * 2 + card + label_h
    px = bytearray([224, 228, 234, 255] * (W * H))  # 浅灰底
    def setp(x, y, rgb):
        i = (y * W + x) * 4
        px[i:i+3] = bytes(rgb)
    for k, style in enumerate(['timeline', 'gradient', 'arrow']):
        cx = margin + k * (card + gap)          # 卡片左上
        for y in range(card):
            for x in range(card):
                # 白色圆角卡片
                qx = abs(x - card/2) - (card/2 - 12); qy = abs(y - card/2) - (card/2 - 12)
                sd = math.hypot(max(qx,0), max(qy,0)) + min(max(qx,qy),0) - 12
                if sd <= 0: setp(cx + x, margin + y, (255,255,255))
        # 图标
        w, raw = render(style, out=size)
        for y in range(size):
            for x in range(size):
                i = (y * size + x) * 4 + y + 1
                if raw[i+3] > 0:
                    a = raw[i+3] / 255
                    bx, by = cx + (card - size)//2 + x, margin + (card - size)//2 + y
                    base = px[(by * W + bx) * 4:(by * W + bx) * 4 + 3]
                    setp(bx, by, [int(base[j] * (1 - a) + raw[i+j] * a) for j in range(3)])
        # 数字角标
        glyph = DIGITS[str(k + 1)]
        gx, gy = cx + 8, margin + card + 6
        for yy in range(5):
            for xx in range(3):
                if glyph[yy][xx] == '1':
                    for sy in range(4):
                        for sx in range(4):
                            setp(gx + xx*4 + sx, gy + yy*4 + sy, (60, 66, 78))
    rows = bytearray()
    for y in range(H):
        rows += bytearray([0]) + px[y*W*4:(y+1)*W*4]
    open('icon-preview.png', 'wb').write(png_bytes(W, rows))
    print('written icon-preview.png', f'{W}x{H}')

if __name__ == '__main__':
    if len(sys.argv) >= 3 and sys.argv[1] == 'install':
        style = sys.argv[2]
        write_icon(style, 'icon.png')
        print('已应用为 icon.png（重启应用生效）')
    else:
        write_icon('trace', 'icon.png')  # 默认：正式图标
        if len(sys.argv) > 1 and sys.argv[1] == 'candidates':
            for st in ['timeline', 'gradient', 'arrow']:
                write_icon(st, f'icon-{st}.png')
            make_preview()
