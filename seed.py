# -*- coding: utf-8 -*-
"""生成测试数据：5 棵事项树 + 3 个附件，写入 %APPDATA%/事项追踪/"""
import json, os, random, string, struct, time, zlib
from datetime import datetime

BASE = os.path.join(os.environ['APPDATA'], '事项追踪')
ATT = os.path.join(BASE, 'attachments')
os.makedirs(ATT, exist_ok=True)

# ---------- 生成简单 PNG（无 PIL 依赖） ----------
def chunk(tag, data):
    c = tag + data
    return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xffffffff)

def make_png(path, w, h, base_rgb, stripe_rgb, bar_rgb):
    raw = b''
    for y in range(h):
        raw += b'\x00'
        for x in range(w):
            c = base_rgb
            if 8 <= x < w - 16 and y % 14 < 1:  # 网格横线
                c = stripe_rgb
            if 16 <= x < w - 24 and h - 20 >= y > h - 20 - (x - 16) // 3 and (x - 16) % 9 < 6:  # 上升柱状
                c = bar_rgb
            raw += bytes(c)
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr)
                + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))

def store(name, w, h, base, stripe, bar):
    tag = ''.join(random.choices('0123456789abcdef', k=8))
    stored = f'{int(time.time()*1000)}-{tag}-{name}'
    make_png(os.path.join(ATT, stored), w, h, base, stripe, bar)
    return stored

F_DASH = store('核心指标看板.png', 340, 210, (244, 247, 252), (226, 232, 240), (51, 112, 255))
F_ERR  = store('登录超时报错截图.png', 340, 210, (253, 242, 242), (245, 210, 210), (229, 72, 77))
F_LOG  = None
log_stored = f'{int(time.time()*1000)}-log-repro.log'
with open(os.path.join(ATT, log_stored), 'w', encoding='utf-8') as f:
    f.write('[2026-12-09 14:02:11] POST /login timeout after 3008ms (attempt 1)\n'
            '[2026-12-09 14:02:14] POST /login timeout after 3005ms (attempt 2)\n'
            '[2026-12-09 14:02:20] pool stat: active=64 idle=0 waiting=23\n'
            '[2026-12-09 14:02:21] WARN  connection pool exhausted\n')
F_LOG = log_stored

def size_of(stored): return os.path.getsize(os.path.join(ATT, stored))

# ---------- 数据结构 ----------
def TS(s): return int(datetime.strptime(s, '%Y-%m-%d %H:%M').timestamp() * 1000)
_seq = [0]
def nid(p):
    _seq[0] += 1
    return f'{p}{_seq[0]}'

def ev(ts, typ, text, file=None, hidden=False):
    e = {'id': nid('e'), 'ts': TS(ts), 'type': typ, 'text': text, 'file': file}
    if hidden: e['hidden'] = True
    return e

def file_meta(stored, name, mime):
    return {'storedName': stored, 'name': name, 'mime': mime, 'size': size_of(stored)}

def node(title, priority=1, status='active', completed=False, highlight=False,
         due='', created='2026-12-10 09:00', updated='2026-12-15 18:00',
         completedAt=None, children=None, events=None, note_id=True):
    return {
        'id': nid('n'), 'title': title, 'note': '', 'priority': priority,
        'status': status, 'completed': completed,
        'completedAt': TS(completedAt) if completedAt else None,
        'archivedAt': TS(updated) if status == 'archived' else None,
        'highlight': highlight, 'dueDate': due, 'parentId': None,
        'createdAt': TS(created), 'updatedAt': TS(updated),
        'children': children or [], 'events': events or [],
    }

def attach(ts, stored, name, mime):
    return ev(ts, 'attachment', f'添加节点产物：{name}', file_meta(stored, name, mime))

A = 'active'; DONE = True

roots = [
    # T1 周报：高优先级 + 今天截止 + 高亮 + 三层嵌套 + 备注/截图
    node('Q4 收尾周报', 0, highlight=True, due='2026-12-16', created='2026-12-12 09:10', updated='2026-12-16 09:40', children=[
        node('汇总本周数据', 0, completed=True, completedAt='2026-12-15 11:30', created='2026-12-12 09:12', updated='2026-12-15 11:30', children=[
            node('导出核心指标截图', 0, completed=True, completedAt='2026-12-14 16:00', created='2026-12-13 10:00', updated='2026-12-14 16:00',
                 events=[ev('2026-12-13 10:00', 'created', '创建为「汇总本周数据」的分项'),
                         attach('2026-12-14 15:58', F_DASH, '核心指标看板.png', 'image/png'),
                         ev('2026-12-14 16:00', 'complete', '标记完成')]),
        ], events=[
            ev('2026-12-12 09:12', 'created', '创建为「Q4 收尾周报」的分项'),
            ev('2026-12-13 10:05', 'subtask-add', '添加分项：导出核心指标截图'),
            ev('2026-12-13 11:20', 'note', '数据口径以 11/30 快照为准，灰度数据单独一行'),
            ev('2026-12-14 16:01', 'subtask-done', '完成分项：导出核心指标截图'),
            ev('2026-12-15 11:30', 'complete', '标记完成', hidden=True),   # 演示单条隐藏
        ]),
        node('撰写初稿', 0, created='2026-12-13 09:00', updated='2026-12-16 09:40', children=[
            node('完成故障复盘章节', 0, created='2026-12-15 14:00', updated='2026-12-15 14:00',
                 events=[ev('2026-12-15 14:00', 'created', '创建为「撰写初稿」的分项')]),
        ], events=[
            ev('2026-12-13 09:00', 'created', '创建为「Q4 收尾周报」的分项'),
            ev('2026-12-13 09:05', 'note', '结构：本周进展 / 风险与依赖 / 下周计划'),
            ev('2026-12-15 14:00', 'subtask-add', '添加分项：完成故障复盘章节'),
        ]),
        node('主管评审', 0, created='2026-12-15 16:00', updated='2026-12-15 16:00',
             events=[ev('2026-12-15 16:00', 'created', '创建为「Q4 收尾周报」的分项')]),
    ], events=[
        ev('2026-12-12 09:10', 'created', '创建事项，截止 2026-12-16'),
        ev('2026-12-12 09:12', 'subtask-add', '添加分项：汇总本周数据'),
        ev('2026-12-13 08:50', 'priority', '优先级：中 → 高'),
        ev('2026-12-13 09:00', 'subtask-add', '添加分项：撰写初稿'),
        ev('2026-12-14 10:00', 'highlight-on', '设为高亮'),
        ev('2026-12-15 16:00', 'subtask-add', '添加分项：主管评审'),
        ev('2026-12-16 09:40', 'note', '初稿完成 80%，只差故障复盘部分；评审约在明天上午'),
    ]),

    # T2 Q1 规划：未来截止 + 部分完成
    node('Q1 OKR 规划', 1, due='2026-12-20', created='2026-12-09 15:00', updated='2026-12-15 17:30', children=[
        node('竞品功能对比', 1, completed=True, completedAt='2026-12-14 18:00', created='2026-12-09 15:05', updated='2026-12-14 18:00',
             events=[ev('2026-12-09 15:05', 'created', '创建为「Q1 OKR 规划」的分项'),
                     ev('2026-12-14 18:00', 'complete', '标记完成')]),
        node('目标拆解', 1, created='2026-12-12 10:00', updated='2026-12-15 17:30', children=[
            node('拆解 KR1', 1, created='2026-12-15 17:30', updated='2026-12-15 17:30',
                 events=[ev('2026-12-15 17:30', 'created', '创建为「目标拆解」的分项')]),
        ], events=[
            ev('2026-12-12 10:00', 'created', '创建为「Q1 OKR 规划」的分项'),
            ev('2026-12-15 17:30', 'subtask-add', '添加分项：拆解 KR1'),
        ]),
    ], events=[
        ev('2026-12-09 15:00', 'created', '创建事项，截止 2026-12-20'),
        ev('2026-12-09 15:01', 'subtask-add', '添加分项：竞品功能对比'),
        ev('2026-12-10 09:00', 'note', '先看上季度复盘的遗留项，再定目标'),
        ev('2026-12-12 10:00', 'subtask-add', '添加分项：目标拆解'),
        ev('2026-12-14 18:01', 'subtask-done', '完成分项：竞品功能对比'),
    ]),

    # T3 故障修复：逾期 3 天 + 截图/日志附件
    node('修复登录偶发超时', 0, due='2026-12-13', created='2026-12-08 10:00', updated='2026-12-15 11:00', children=[
        node('复现问题', 0, completed=True, completedAt='2026-12-09 14:30', created='2026-12-08 10:05', updated='2026-12-09 14:30',
             events=[ev('2026-12-08 10:05', 'created', '创建为「修复登录偶发超时」的分项'),
                     attach('2026-12-09 14:25', F_ERR, '登录超时报错截图.png', 'image/png'),
                     ev('2026-12-09 14:30', 'complete', '标记完成')]),
        node('定位根因', 0, created='2026-12-10 09:00', updated='2026-12-15 11:00',
             events=[ev('2026-12-10 09:00', 'created', '创建为「修复登录偶发超时」的分项'),
                     attach('2026-12-15 10:55', F_LOG, 'repro.log', 'text/plain'),
                     ev('2026-12-15 11:00', 'note', '怀疑连接池耗尽（pool exhausted），待压测验证'),
                     ev('2026-12-15 11:00', 'move', '调整顺序（「修复登录偶发超时」内）')]),
    ], events=[
        ev('2026-12-08 10:00', 'created', '创建事项，截止 2026-12-13'),
        ev('2026-12-08 10:05', 'subtask-add', '添加分项：复现问题'),
        ev('2026-12-08 16:00', 'note', '灰度 5% 后出现，高峰期明显；回滚后恢复'),
        ev('2026-12-10 09:00', 'subtask-add', '添加分项：定位根因'),
        ev('2026-12-09 14:31', 'subtask-done', '完成分项：复现问题'),
    ]),

    # T4 已完成且已归档
    node('报销 11 月差旅', 2, status='archived', completed=True, completedAt='2026-12-11 15:50',
         created='2026-12-10 11:00', updated='2026-12-11 16:00', children=[
        node('提交发票扫描件', 2, completed=True, completedAt='2026-12-10 16:30', created='2026-12-10 11:05', updated='2026-12-10 16:30',
             events=[ev('2026-12-10 11:05', 'created', '创建为「报销 11 月差旅」的分项'),
                     ev('2026-12-10 16:30', 'complete', '标记完成')]),
    ], events=[
        ev('2026-12-10 11:00', 'created', '创建事项'),
        ev('2026-12-10 11:05', 'subtask-add', '添加分项：提交发票扫描件'),
        ev('2026-12-10 16:31', 'subtask-done', '完成分项：提交发票扫描件'),
        ev('2026-12-11 15:50', 'complete', '标记完成'),
        ev('2026-12-11 16:00', 'archive', '归档'),
    ]),

    # T5 今天创建（今日视图「今天创建」组）
    node('读书：《领域驱动设计》', 2, created='2026-12-16 08:30', updated='2026-12-16 08:35',
         events=[ev('2026-12-16 08:30', 'created', '创建事项'),
                 ev('2026-12-16 08:35', 'note', '每天 30 页，先读战略设计部分')]),
]

# 回填 parentId
def fix_parent(n, pid=None):
    n['parentId'] = pid
    for c in n['children']: fix_parent(c, n['id'])
for r in roots: fix_parent(r)

out = os.path.join(BASE, 'data.json')
with open(out, 'w', encoding='utf-8') as f:
    json.dump({'v': 2, 'roots': roots}, f, ensure_ascii=False, indent=2)

total = sum(1 for _ in iter_nodes(roots)) if False else None
def count(ns):
    return sum(1 + count(n['children']) for n in ns)
print(f'OK -> {out}')
print(f'节点数: {count(roots)}，附件: {F_DASH}, {F_ERR}, {F_LOG}')
