/**
 * 地区行数据 —— 全国视图（省）/ 省级视图（市）的**行形状 + 读取**。
 *
 * ## 为什么从 `data.ts` 拆出来
 * 那边已经顶到单文件行数上限（check_app 的 G 项站着），而"省 / 市这两级的行"
 * 是自成一体的一块：它只依赖区划树，不碰城市文件、不碰边界文件。
 *
 * ## ★★ 本文件替读者守住的头一条：**"市"到底指哪些节点**
 * 直辖市 / 特别行政区在区划树里**没有市那一层**（腾讯对 `110100`「市辖区」返回
 * 0 个下级）—— 省节点的 `children` 直接是区。于是：
 *
 * | 判据 | 后果 |
 * |------|------|
 * | 只扫 `children`（错） | ① 市级那一档铺出一屏「东城 —」「西城 —」… —— **区被当成了市**，且它们 `cityId` 为 null，全显示"待收录"，市标（北京 57）反而一枚没有；② 区级那一档**什么都不出** —— 区分片按**市的 adcode**懒加载，这些"区"cityId 是 null ⇒ 一个都拉不到 |
 * | `level === 'city'` ∪ **自身即市的省**（对） | 市级 = 北京一枚；区级 = 16 个真区 |
 *
 * ★ 判据读树上的 `isCity`（`build.py` 按 adcode 段写入，**与收录状态无关**）。
 *   别拿 `cityId` 反推：那样未收录的直辖市（天津）会被判成普通省，它的区照样被当市。
 */

import { loadDistrictBounds, loadDistrictTree } from './data'
import { PROVINCES } from './provinceAdcodes'

/* ────────────────────────────────────────────────
 * 全国视图的行数据
 * ────────────────────────────────────────────── */

/**
 * 一行省级单位 —— **UI 只认这个形状**，不直接吃 `DistrictProvinceNode`。
 *
 * 多出来的两处 `null` 是刻意的，它们是本项目最容易被做错的语义：
 * - `center: null` → **区划树还没生成**（没跑 `data:build`），地图上撒不了徽标。
 *   与"坐标是 (0,0)"是两件事，所以不能用零值糊弄。
 * - `poiCount: null` → **待收录**，UI 要显示「—」而不是「0」。
 */
export interface ProvinceRow {
  adcode: string
  name: string
  fullname: string
  center: { lng: number; lat: number } | null
  poiCount: number | null
  cityCount: number
  childCount: number
}

export interface NationalView {
  rows: ProvinceRow[]
  /** 区划树是否存在。false 时没有任何坐标，地图只能空着 + 面板给引导 */
  hasTree: boolean
}

/**
 * 全国视图的数据。
 *
 * ★ **区划树缺席时必须仍然可用**：树是采集流水线的产物，在跑完 step7 之前
 *   根本不存在。此时用 34 个省级单位清单兜底 —— 列表照常列出 34 行、
 *   全部显示「待收录」。这比一张"数据加载失败"的卡片诚实得多：
 *   我们确实还没做，不是做不出来。
 */
export async function loadNationalView(): Promise<NationalView> {
  const tree = await loadDistrictTree()

  if (tree) {
    return {
      hasTree: true,
      rows: tree.provinces.map((p) => ({
        adcode: p.adcode,
        name: p.name,
        fullname: p.fullname,
        center: p.center,
        // ⚠️ 树里 poiCount 是必填数字，但 0 在这里的真实含义是"未收录"。
        //    转成 null 让 UI 走「待收录」分支 —— 别把 0 透出去。
        poiCount: p.cityCount > 0 ? p.poiCount : null,
        cityCount: p.cityCount,
        childCount: p.childCount,
      })),
    }
  }

  return {
    hasTree: false,
    rows: PROVINCES.map((p) => ({
      adcode: p.adcode,
      name: p.name,
      fullname: p.fullname,
      center: null,
      poiCount: null,
      cityCount: 0,
      childCount: 0,
    })),
  }
}

/* ────────────────────────────────────────────────
 * 省级视图
 * ────────────────────────────────────────────── */

/** 一行下辖单位 —— 判据是 `cityId !== null`（是否已收录），不是计数 */
export interface CityRow {
  adcode: string
  name: string
  cityId: string | null
  /** 中心点。区划树未生成时为 null */
  center: { lng: number; lat: number } | null
  /** `null` = 待收录。**不要用 0 表达它** */
  poiCount: number | null
}

/** 一行下辖单位 + 它属于哪个省 —— 首页揭示市级时要按视野挑，必须有归属 */
export interface CityRowWithParent extends CityRow {
  provinceAdcode: string
  provinceName: string
}

/**
 * 全国所有**市**，摊平成一维。
 *
 * 用途只有一个：**首页放大到市级时，挑出"当前视野里那些市"**。
 *
 * 为什么不能按"省中心是否在视野内"来挑 —— 首页 fit 之后缩放是 4.4 左右
 * （这个数随容器尺寸变，见 `zoomTiers.ts` 文件头），放大到 6.5 时视野宽度
 * 只有一两个经度，**很可能整块都在省内部**，省中心根本不入镜，
 * 于是"视野内一个省都没有"→ 地图空掉。按市中心筛选就没有这个问题：
 * 视野里看得见哪几个市，就铺哪几个。
 *
 * ## ★★ "市" = `level === 'city'` 的节点 **∪ 自身即市的省节点**（`isCity`）
 * 直辖市 / 特别行政区在区划树里**没有市那一层**：省节点的 children 直接是区
 * （腾讯对 `110100`「市辖区」返回 0 个下级，那一层没有真实节点）。
 * 所以只扫 children 会得到两个错（2026-09-26 用户报的「直辖市的标注不对」）：
 *   ① 市级那一档铺出一屏「东城 —」「西城 —」… —— **区被当成了市**，
 *      而且它们 `cityId` 是 null，全部显示"待收录"，市标（北京 57）反而一枚没有；
 *   ② 区级那一档**什么都不出** —— 区分片是按**市的 adcode**懒加载的，
 *      "区"的 cityId 是 null ⇒ 一个都拉不到 ⇒ 真区（东城 28、西城 8…）永远不上场。
 * 正确做法：这类省**自己**就是那座市，push 它自己，children 一概不进市级清单。
 *
 * ★ 判据读树上的 `isCity`（build 按 adcode 段写入，**与收录状态无关**）：
 *   千万别拿 `cityId` 去反推，那样未收录的直辖市（天津）会被判成普通省，
 *   它的 16 个区照样被当市。
 *
 * 数据全部来自 `district-tree.json`（已在内存里），不额外读文件。
 */
export async function loadAllCityRows(): Promise<CityRowWithParent[]> {
  const tree = await loadDistrictTree()
  if (!tree) return []

  const out: CityRowWithParent[] = []
  for (const p of tree.provinces) {
    if (p.isCity) {
      /**
       * ★★★ 自辖省的下级里，**与省同 adcode 的那一枚是"本体镜像"**，一定要略过
       *   （2026-11-27 用户：「省市区的数值显示不一致」，截图里深圳 67 / 香港 0）。
       *
       *   腾讯给的树里，北京 / 天津 / 上海 / 重庆 / 香港 / 澳门 这 6 个的 `children`
       *   都夹着一枚**与自己同 adcode、同名、`poiCount` 为 0** 的节点
       *   （如 `110000` 的 children 里有 `{adcode:'110000', name:'北京', poiCount:0}`）。
       *   它和下面这段"把已收录的下级也 push 进清单"一撞，就变成**同一 adcode 两行**：
       *   省自己 `57` + 镜像 `0`。徽标按 adcode 落位，后写的那行覆盖前者 ⇒
       *   省级档「香港 57」，退到市档变「香港 0」—— 数字凭空归零。
       *
       *   ★ 别改成"有 poiCount 才 push"来自保：镜像的 poiCount 恰好就是 0，
       *     那样会把真·0 景点的新城也一并吞掉。判据只能是 **adcode 相同**。
       */
      const mirror = (c: { adcode: string }) => c.adcode === p.adcode
      const contained = (p.children ?? []).filter((c) => c.cityId && !mirror(c))
      /**
       * ★★ 省自身未收录、但下级有已收录的（中国台湾 → `711000` 台北）⇒
       *   **不 push 省自己**。否则台湾岛上会同时挂「台湾 —」（灰）和「台北 57」，
       *   读起来像"台湾没收录"；真相是收的是台北这一座城（2026-11-27 同批修）。
       */
      if (p.cityId !== null || contained.length === 0) {
        out.push({
          adcode: p.adcode,
          name: p.name,
          cityId: p.cityId,
          center: p.center,
          poiCount: p.cityId !== null ? p.poiCount : null,
          provinceAdcode: p.adcode,
          provinceName: p.name,
        })
      }
      /**
       * ★★ 自辖省的 children 里**被收录的那一个**也要进清单（2026-11-26）。
       *   中国台湾收的是 `711000` 台北，省节点自己 `cityId` 是 `null` ⇒
       *   只 push 省自己的话，市级那一档铺不出「台北 57」，点它开的城市卡
       *   还会写"还没收录"（`pick` 靠这张表查 `cityId`）。
       *   ⇒ 只挑 `cityId !== null` 的：北京的 16 个区全是 `null`，一枚都不会进
       *     （那条"区被当成市"的老坑因此不受影响）。
       */
      for (const c of contained) {
        out.push({
          adcode: c.adcode,
          name: c.name,
          cityId: c.cityId,
          center: c.center,
          poiCount: c.poiCount,
          provinceAdcode: p.adcode,
          provinceName: p.name,
        })
      }
      continue
    }
    for (const c of p.children ?? []) {
      // 保险：区不进市级清单（普通省的下级按 build 的写法都是市）
      if (c.level === 'district') continue
      out.push({
        adcode: c.adcode,
        name: c.name,
        cityId: c.cityId,
        center: c.center,
        poiCount: c.cityId !== null ? c.poiCount : null,
        provinceAdcode: p.adcode,
        provinceName: p.name,
      })
    }
  }
  return out
}

export interface ProvinceDetail {
  /** 省本身。adcode 不在 34 清单里时为 null（URL 手改的情况） */
  province: ProvinceRow | null
  /**
   * 本页的下级单位 —— **市**。
   *
   * ★ 直辖市 / 特别行政区（`isCity`）返回**它自己**那一枚：它的 children 是区，
   *   不在这一级（理由见 `loadAllCityRows` 文件头那段）。
   */
  cities: CityRow[]
  /**
   * 区划树上有多少**下级市** —— 与「已收录几个」必须分开显示。
   *
   * ★ 直辖市是 1（它自己就是那座市），**不是**它的区数 16 ——
   *   UI 那句「已收录 1 / 16」里的 16 会被读成"16 个下级里只收了 1 个"，
   *   而真相是"本页这一级只有 1 个，且已收录"。
   */
  childCount: number
  /** ★ 这个省**自身就是一座市**（直辖市 / 特别行政区）。判据来自树上的 `isCity` */
  isCity: boolean
  hasTree: boolean
  /** 该省的市级边界文件。没有时地图只撒徽标不画面 */
  boundsAvailable: boolean
}

/**
 * 这个 adcode 代表的单位**自身就是一座市** —— 直辖市 / 特别行政区 / 中国台湾。
 *
 * ## 为什么需要它（2026-11-26 用户：「北京、天津、香港、台湾这种是直辖市，
 * 点的时候应该是放大到市级，而不是放大到省级」）
 * 它们在区划树里 `level === 'province'`（children 直接是**区**），于是 adcode
 * 段式判据（`XX0100` 才算市）把它们判成"省" ⇒ 点一下只落到 `PROVINCE_DRILL_ZOOM`（7）
 * ⇒ 屏幕上是整个华北（实测 z7 视野横跨 ~1300km），而不是用户点的那座城。
 * 但用户点「北京」要看的就是**北京这座城**，这一下跨的量级是**市**那一档。
 *
 * ★ 判据读树上的 `isCity` —— 与 `loadAllCityRows` / `loadProvinceDetail` **同一个字段**：
 *   它是 `build.py` 按 adcode 段写入的，**与收录状态无关**（未收录的天津照样是市）。
 *   别用 `cityId` 反推（那样天津会被判成普通省），也别在这里另写一份 adcode 白名单。
 * ★ 只对 `XX0000` 应答：普通市（`510100`）由 `districtFocus.isCityAdcode` 认，不必读树。
 * ★ 树没生成时返回 `false` ⇒ 退回"按省处理"（与旧行为一致，此时也没有下级数据可看）。
 */
export async function isSelfCity(adcode: string): Promise<boolean> {
  if (!adcode.endsWith('0000')) return false
  const tree = await loadDistrictTree()
  return tree?.provinces.find((p) => p.adcode === adcode)?.isCity ?? false
}

export async function loadProvinceDetail(adcode: string): Promise<ProvinceDetail> {
  const tree = await loadDistrictTree()
  const meta = PROVINCES.find((p) => p.adcode === adcode) ?? null

  if (!tree) {
    return {
      province: meta
        ? {
            adcode: meta.adcode,
            name: meta.name,
            fullname: meta.fullname,
            center: null,
            poiCount: null,
            cityCount: 0,
            childCount: 0,
          }
        : null,
      cities: [],
      childCount: 0,
      isCity: false,
      hasTree: false,
      boundsAvailable: false,
    }
  }

  const node = tree.provinces.find((p) => p.adcode === adcode) ?? null
  const bounds = await loadDistrictBounds(adcode)

  // ★ 直辖市：本页的下级是**它自己**（children 是区，属下一级）。
  //   这不是"省页显示城市页内容"，是这类单位本来就没有中间的市层。
  //
  // ★★ 中国台湾（2026-11-26 用户报「省级 57，放大对不上」的另一半）：
  //   收录的单位是 `711000` **台北**，而省节点 `710000` 自己的 `cityId` 是 `null`
  //   ⇒ 面板写「台湾还没收录，我们还没开始采集这座城市的点位」，
  //   而同一屏地图上铺着「台北 57」「中正区 7」—— 一句话与一张图互相打脸。
  //   判据落**有没有一个已收录的下级**，有就用它当本页的城（台湾 → 台北）。
  const isCity = node?.isCity ?? false
  if (node && isCity) {
    const own = node.cityId !== null ? node : (node.children ?? []).find((c) => c.cityId !== null)
    return {
      province: {
        adcode: node.adcode,
        name: node.name,
        fullname: node.fullname,
        center: node.center,
        poiCount: node.cityCount > 0 ? node.poiCount : null,
        cityCount: node.cityCount,
        childCount: node.childCount,
      },
      cities: [
        {
          adcode: own?.adcode ?? node.adcode,
          name: own?.name ?? node.name,
          cityId: own?.cityId ?? null,
          center: own?.center ?? node.center,
          poiCount: own?.cityId != null ? own.poiCount : null,
        },
      ],
      childCount: 1,
      isCity: true,
      hasTree: true,
      boundsAvailable: bounds !== null,
    }
  }

  return {
    province: node
      ? {
          adcode: node.adcode,
          name: node.name,
          fullname: node.fullname,
          center: node.center,
          poiCount: node.cityCount > 0 ? node.poiCount : null,
          cityCount: node.cityCount,
          childCount: node.childCount,
        }
      : null,
    cities: (node?.children ?? [])
      .filter((c) => c.level !== 'district')
      .map((c) => ({
        adcode: c.adcode,
        name: c.name,
        cityId: c.cityId,
        center: c.center,
        poiCount: c.cityId !== null ? c.poiCount : null,
      })),
    childCount: node?.childCount ?? 0,
    isCity: false,
    hasTree: true,
    boundsAvailable: bounds !== null,
  }
}
