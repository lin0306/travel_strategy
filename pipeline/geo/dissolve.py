"""多边形「并集」—— 靠**边消除**把相邻行政区拼成一整块。

## 为什么需要

`districts-own` 的每一份包，key 用的是**腾讯那份的成员**（前端按 adcode 查表的契约）。
多数地方腾讯与高德是一对一，但**澳门不是**：

| 腾讯（前端现在画的） | 高德（有精确轮廓的） |
|---|---|
| `820100` 澳门半岛 | 花地玛堂区 · 花王堂区 · 望德堂区 · 大堂区 · 风顺堂区 |
| `820200` 氹仔岛 | 嘉模堂区 · 路氹填海区 |
| `820300` 路环岛 | 圣方济各堂区 |

腾讯给的是 5 / 3 / 3 个点的三角形（用户原话：「澳门这个区划怎么放方正正的」），
而高德只有 8 个堂区、没有"半岛/氹仔/路环"这个层级。要不改数据契约（换 8 堂区，
连带 57 个点位的归区全要重算），就把成员**拼起来**。

## 为什么是"边消除"而不是跑 shapely

pipeline 至今只依赖 stdlib（第三方只有 PIL，见 `pipeline/steps/step4_images.py`），
为一次数据修复引一个 C 扩展不划算。而这个算法在这里**恰好成立**：

- 高德的行政区是同一套数据切出来的，相邻两区共享的那条边，**顶点逐点相同**（实测
  澳门 5 个半岛堂区：417 条边里 170 条被消掉，**没有一条悬空半边** —— `odd_verts=0`）；
- 做法就是把每条边按「无序顶点对」计数，出现 2 次的（一正一反）是内部共享边，
  丢掉；剩 1 次的就是外轮廓，再按顶点串成环。

★ 一旦顶点对不齐（不同源、或先抽稀再合并），就会留下悬空边、串不成环。
  所以**必须在抽稀之前合并** —— `merge_rings()` 的调用顺序就是这个原因。
"""

from __future__ import annotations

from collections import defaultdict


def to_pts(flat: list[float], nd: int = 5) -> list[tuple[float, float]]:
    """扁平串 `[lng,lat,lng,lat,…]` → 点列表（去尾部闭合点，按 `nd` 位归一）。

    ★ 归一精度必须与落盘精度一致：`nd=6` 时两个本该相同的点会因为第 6 位差 1
      而被当成两条不同的边 ⇒ 边消除失败、轮廓碎成一堆小环。
    """
    pts = [(round(flat[i], nd), round(flat[i + 1], nd)) for i in range(0, len(flat) - 1, 2)]
    while len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts


def dissolve_rings(
    rings: list[list[float]], nd: int = 5,
) -> tuple[list[list[tuple[float, float]]], dict]:
    """把若干环的并集解成「外轮廓环」。

    @return `(环列表, 统计)`；统计里 `odd_verts` 必须为 0 —— 非 0 说明共享边没对齐，
            这时候的输出**不可信**，调用方应当退回"逐成员原样拼接"。
    """
    count: dict[tuple, int] = defaultdict(int)
    for flat in rings:
        pts = to_pts(flat, nd)
        n = len(pts)
        for i in range(n):
            a, b = pts[i], pts[(i + 1) % n]
            if a == b:
                continue
            # 无序键：同一条边被相邻两区各走一次（方向相反）⇒ 计数 2
            count[(a, b) if a < b else (b, a)] += 1

    kept = [k for k, c in count.items() if c == 1]
    shared = sum(1 for c in count.values() if c > 1)

    adj: dict[tuple, list[tuple]] = defaultdict(list)
    for a, b in kept:
        adj[a].append(b)
        adj[b].append(a)
    odd = sum(1 for ns in adj.values() if len(ns) != 2)

    out: list[list[tuple[float, float]]] = []
    seen: set[tuple] = set()
    for start in adj:
        if start in seen:
            continue
        ring = [start]
        seen.add(start)
        prev, cur, ok = None, start, True
        while True:
            nxt = [p for p in adj[cur] if p != prev]
            if not nxt:
                ok = False
                break
            prev, cur = cur, nxt[0]
            if cur == start:
                break
            if cur in seen:
                ok = False
                break
            seen.add(cur)
            ring.append(cur)
        if ok and len(ring) >= 3:
            out.append(ring)
    return out, {"edges": sum(count.values()), "shared": shared,
                 "kept": len(kept), "odd_verts": odd, "rings": len(out)}
