/* ===========================================================================
 * app.js  ——  聚合游戏平台「假数据版」渲染与实时聚合
 *
 * 经典 <script> 加载（非 module），无 import / export，无外部库。
 * 依赖 window.DATA（由 data.js 提供）。
 *
 * 聚合规则均在函数内【实时计算】，不写死：
 *   - Game.totalPlaytimeMinutes = Σ platforms[].totalMinutes
 *   - Game.firstPlayedAt / lastPlayedAt = 各端极值
 *   - 平台分布 / 年度统计 / 周柱状图 均由原始数据实时聚合。
 * ======================================================================== */

(function () {
  'use strict';

  /* ============================ 数据源 ==============================
   * 规则（用户 2026-10-18 确认）：**先不做跨平台合并**。
   * 每拉取一个官方平台，后端就单独生成一份 data_<平台>.js，各平台各算各的，
   * 详情页按「该平台自己的字段规则」展示。合并/聚合视图以后再做。
   * ================================================================= */
  var SOURCES = {
    steam:  { varName: 'GAME_DATA_STEAM',  label: '我的 Steam',  short: 'Steam',  platform: 'steam' },
    xbox:   { varName: 'GAME_DATA_XBOX',   label: '我的 Xbox',   short: 'Xbox',   platform: 'xbox' },
    // 任天堂：一个数据源下挂 Switch / Switch 2 / 3DS 三台主机（2026-10-19 用户定，和 RA 多主机同构）
    nintendo: { varName: 'GAME_DATA_NINTENDO', label: '我的 Nintendo', short: 'Nintendo', platform: 'nintendo' },
    // 手机：屏幕账本 App 导出的使用数据（手动导入，没有联网接口）。2026-10-20 用「手机」替掉了 PSN 占位。
    phone:  { varName: 'GAME_DATA_PHONE',  label: '我的手机',   short: '手机',    platform: 'phone' },
    epic:   { varName: 'GAME_DATA_EPIC',   label: '我的 Epic',   short: 'Epic',   platform: 'epic' },
    retro:  { varName: 'GAME_DATA_RETRO',  label: 'Retro 成就',   short: 'Retro',  platform: 'retroachievements' },
    // PC（Playnite 本地库）与模拟器（RetroArch / PCSX2 / Dolphin 本地计数器）：
    // 由导入页「重建」按钮生成本地数据，与官方平台互不重叠（归属判定时已排除）
    pc:     { varName: 'GAME_DATA_PC',    label: '我的 PC',     short: 'PC',     platform: 'pc' },
    emu:    { varName: 'GAME_DATA_EMU',   label: '我的模拟器',  short: '模拟器',  platform: 'emu' }
  };
  /** 顶部游戏库页签里显示的顺序（用户 2026-10-20 定：Nintendo / Xbox / Steam / Retro / Epic / 手机） */
  var SOURCE_ORDER = ['nintendo', 'xbox', 'steam', 'retro', 'epic', 'phone', 'pc', 'emu'];

  /* ==================== 自定义标记（全平台，2026-11-04） ====================
   * 用户手改的标记唯一真源 = SQLite user_game_mark；前端从 data_custom.js（DB 派生快照）
   * 读 window.GAME_DATA_CUSTOM.games，主键 = <platform>:<externalId>（2026-12-24 切 SQLite）。
   * 初始化时把标记注入到每个游戏 platforms[].extra —— 列表 / 详情 / 统计共用同一份内存对象，
   * 不用改任何 importer，重新拉数据后刷新页面会自动重新注入，手改不会被冲掉。
   * 以后要加新状态，只改 CUSTOM_STATUS 这张表：后端只做格式校验，不认具体值。
   * 「已通关」不另做样式：isBeatenAward() 认 customStatus === 'finished'，
   * 直接复用 Retro 页签那套绿框 + 成就条右侧绿勾（与 RA 官方 beaten 同款）。
   * 线上只读版（GH_STATIC）仍显示标记，但隐藏编辑按钮。
   */
  var CUSTOM_STATUS = [
    { key: 'finished', label: '已通关', color: '#1d9e75' }
  ];
  var CUSTOM_MARKS = {};

  function customKeyOf(p) {
    return String((p && p.platform) || 'unknown') + ':' + String((p && p.externalId) || '');
  }
  function customKeys(game) {
    return (game.platforms || []).map(function (p) { return customKeyOf(p); });
  }
  /** 写入用的主键：已有标记的优先沿用旧键，否则用第一个平台 */
  function customWriteKey(game) {
    var ps = game.platforms || [];
    for (var i = 0; i < ps.length; i++) {
      if (CUSTOM_MARKS[customKeyOf(ps[i])]) return customKeyOf(ps[i]);
    }
    return ps.length ? customKeyOf(ps[0]) : '';
  }
  function customMarkOf(game) {
    var ks = customKeys(game);
    for (var i = 0; i < ks.length; i++) {
      if (CUSTOM_MARKS[ks[i]]) return CUSTOM_MARKS[ks[i]];
    }
    return null;
  }
  function customStatusDef(key) {
    for (var i = 0; i < CUSTOM_STATUS.length; i++) {
      if (CUSTOM_STATUS[i].key === key) return CUSTOM_STATUS[i];
    }
    return null;
  }
  /** 原地写入内存对象（引用不变）；重复调用安全，旧字段会先清掉 */
  function applyCustomMarks() {
    CUSTOM_MARKS = (window.GAME_DATA_CUSTOM && window.GAME_DATA_CUSTOM.games) || {};
    SOURCE_ORDER.forEach(function (s) {
      var d = window[SOURCES[s].varName];
      if (!d || !d.games) return;
      d.games.forEach(function (g) {
        var m = customMarkOf(g);
        (g.platforms || []).forEach(function (p) {
          if (!p.extra) p.extra = {};
          delete p.extra.customStatus;
          delete p.extra.customStatusLabel;
          delete p.extra.customColor;
          delete p.extra.customNote;
          delete p.extra.customTags;
          if (!m) return;
          var def = customStatusDef(m.status);
          if (m.status) {
            p.extra.customStatus = m.status;
            p.extra.customStatusLabel = def ? def.label : m.status;
            p.extra.customColor = def ? def.color : '#888780';
          }
          if (m.note) p.extra.customNote = m.note;
          if (m.tags && m.tags.length) p.extra.customTags = m.tags;
        });
      });
    });
  }
  /** 标记改完后：所有源的过滤缓存都可能失效（数据是原地改的，引用没变） */
  function invalidateAllSources() {
    _srcFilterCache = {};
    refreshData();
  }

  function emptyData() { return { schemaVersion: 1, platforms: [], ownerId: null, games: [] }; }

  /**
   * 「查不到名字」的游戏：标题仍是 32 位十六进制代号，或目录补录失败
   * （extra.catalogFailed —— Epic 内部/占位条目，连真名都查不到）。
   * 用户 2026-10-20 拍板：这类条目在界面上隐藏（看着难受、也不知道是什么游戏）。
   * 只影响显示；window.GAME_DATA_* 原始数据仍保留，想恢复显示删掉这个判断即可。
   */
  function isUnresolvedGame(g) {
    if (/^[0-9a-f]{32}$/i.test(String((g && g.title) || ''))) return true;
    var plays = (g && g.platforms) || [];
    for (var i = 0; i < plays.length; i++) {
      var ex = plays[i] && plays[i].extra;
      if (ex && ex.catalogFailed) return true;
    }
    return false;
  }

  /**
   * 用户手动「不显示」的条目（目前只有手机应用：在详情页点「隐藏」）。
   * 用户 2026-10-20 定：隐藏的**列表和统计都不算**，所以统一在 sourceData 这一层滤掉，
   * 上层（列表 / 生涯 / 概览条 / 全部页签）不会再各算一套。
   */
  function isHiddenEntry(g) {
    var plays = (g && g.platforms) || [];
    for (var i = 0; i < plays.length; i++) {
      var ex = plays[i] && plays[i].extra;
      if (ex && ex.hidden) return true;
    }
    return false;
  }

  /** sourceData 的过滤缓存：键是数据对象引用，重新拉取后引用变了自动失效 */
  var _srcFilterCache = {};

  /** 手动改了显示开关后，丢掉这个源的缓存（数据是原地改的，引用没变） */
  function invalidateSource(src) {
    delete _srcFilterCache[src];
    refreshData();
  }

  /** 取某平台已拉取的数据（已滤掉查不到名字的条目 + 被隐藏的条目）；没拉过返回 null */
  function sourceData(src) {
    var def = SOURCES[src];
    if (!def) return null;
    var d = window[def.varName];
    if (!d || !d.games) return null;
    var hit = _srcFilterCache[src];
    if (hit && hit.raw === d) return hit.out;
    var needFilter = false;
    for (var i = 0; i < d.games.length; i++) {
      if (isUnresolvedGame(d.games[i]) || isHiddenEntry(d.games[i])) { needFilter = true; break; }
    }
    var out = d;
    if (needFilter) {
      var copy = {};
      for (var k in d) { if (Object.prototype.hasOwnProperty.call(d, k)) copy[k] = d[k]; }
      copy.games = d.games.filter(function (g) { return !isUnresolvedGame(g) && !isHiddenEntry(g); });
      out = copy;
    }
    _srcFilterCache[src] = { raw: d, out: out };
    return out;
  }

  /** 第一个已经拉过数据的平台（页面初次打开时默认展示它） */
  function firstAvailableSource() {
    for (var i = 0; i < SOURCE_ORDER.length; i++) {
      if (sourceData(SOURCE_ORDER[i])) return SOURCE_ORDER[i];
    }
    return null;
  }

  /**
   * 「全部」视图的数据：把所有已拉取平台的数据**合并**到一起展示。
   * 注意：只是展示层合并，落盘仍各平台独立（每个游戏的 platforms[].platform 标记保留，
   * 点 Steam / Xbox 页签时按这个标记筛回去，不会混淆）。
   *
   * 手机是例外（用户 2026-10-20 拍板）：微信、B站这类应用**不混进「全部」和生涯页**，
   * 只在「手机」页签里看。但手机的平台元数据要收进来，否则「手机」蓝标签会退回灰色。
   */
  function combinedData() {
    var games = [], plats = [], platSeen = {};
    SOURCE_ORDER.forEach(function (s) {
      var d = sourceData(s);
      if (!d) return;
      (d.platforms || []).forEach(function (pl) {
        if (!platSeen[pl.id]) { platSeen[pl.id] = 1; plats.push(pl); }
      });
      if (s === 'phone') {
        // 手机端只有标成「单机」的 AI 移植游戏进入「全部」口径，其余手机应用仍留在手机页签
        (d.games || []).forEach(function (g) {
          var ex = (((g.platforms || [])[0] || {}).extra) || {};
          if (ex.categoryKey === 'solo' || ex.category === '单机') games.push(g);
        });
        return;
      }
      d.games.forEach(function (g) { games.push(g); });
    });
    if (!games.length && !plats.length) return emptyData();
    return { schemaVersion: 1, platforms: plats, ownerId: null, games: games };
  }

  /** 当前是否在「手机」页签范围内（手机 / 游戏 / 应用 三个子页签都算） */
  function inPhoneScope() {
    return currentPlatform === 'phone' || String(currentPlatform || '').indexOf('phone:') === 0;
  }

  /** 当前页签该显示的游戏池：手机页签 = 手机应用；其余 = 除手机外的全部 */
  function displayPool() {
    if (inPhoneScope()) return (sourceData('phone') || { games: [] }).games || [];
    return DATA.games;
  }

  /**
   * 手机页签的「已隐藏」栏。
   * 隐藏的应用从列表和统计里排掉了（sourceData 层过滤），所以**在列表里点不到它**，
   * 也就没法进详情页点「恢复显示」—— 这里把它们列成一排小标签，点标签打开详情页恢复。
   * 数据直接读 window.GAME_DATA_PHONE（原始数据，含隐藏项，不过滤）。
   */
  function phoneHiddenGames() {
    var d = window.GAME_DATA_PHONE;
    if (!d || !d.games) return [];
    return d.games.filter(function (g) {
      var p = (g.platforms || [])[0] || {};
      return p.platform === 'phone' && (p.extra || {}).hidden;
    });
  }

  function appendPhoneHiddenBar(listEl) {
    var hidden = phoneHiddenGames();
    if (!inPhoneScope() || !hidden.length) return;
    var bar = document.createElement('div');
    bar.className = 'ph-hidden-bar';
    var chips = hidden.map(function (g) {
      return '<button class="ph-hidden-chip" data-ph-pkg="' + esc(((g.platforms[0] || {}).extra || {}).pkg || '') + '" title="点开详情，可恢复显示">' +
        esc(g.title) + '</button>';
    }).join('');
    bar.innerHTML = '<span class="ph-hidden-label">已隐藏 ' + hidden.length +
      ' 个应用（列表和统计里都不算）：</span>' + chips;
    listEl.appendChild(bar);
    [].forEach.call(bar.querySelectorAll('.ph-hidden-chip'), function (btn) {
      btn.addEventListener('click', function () {
        var pkg = btn.getAttribute('data-ph-pkg');
        var g = hidden.filter(function (x) {
          return (((x.platforms[0] || {}).extra || {}).pkg) === pkg;
        })[0];
        if (g) openDetail(g);
      });
    });
  }

  /** 拉完新平台后重建合并视图（仅旧页面兜底用；2026-12-24 起页面数据统一读标准数据） */
  function refreshData() { DATA = combinedData(); }

  /**
   * 重新从后端 SQLite 标准库拉取（/api/standard），原位刷新 window.GAME_DATA_STANDARD。
   * standard_view.js 与生涯统计都直接读这个数组引用，所以清空再填入（引用不变）即可。
   * 线上静态版（GH_STATIC）无后端，直接 resolve。
   */
  function reloadStandardData() {
    if (window.GH_STATIC) return Promise.resolve(window.GAME_DATA_STANDARD || []);
    return fetch('/api/standard', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || '标准库读取失败');
        var arr = window.GAME_DATA_STANDARD || (window.GAME_DATA_STANDARD = []);
        arr.length = 0;
        Array.prototype.push.apply(arr, j.games || []);
        return arr;
      })
      .catch(function (e) {
        console.warn('[标准数据] 刷新失败，保留当前视图：', e);
        return window.GAME_DATA_STANDARD || [];
      });
  }

  /**
   * 导入页专用：拉取 / 重建 / 补全完成后通知这里刷新界面。
   * 2026-12-24 切 SQLite 后各平台数据统一来自 /api/standard（不再加载 data_<平台>.js）：
   * 重拉标准数据 → 重绘游戏库（StdLibrary）与生涯页。
   */
  window.GH_AFTER_SOURCE_RELOAD = function (src) {
    if (src) delete _srcFilterCache[src];
    return reloadStandardData().then(function () {
      refreshData();
      if (currentPage === 'library') { renderLibrary(); }
      if (currentPage === 'career') { renderCareer(); }
      return true;
    });
  };

  var DATA = combinedData();
  var currentPage = 'library';

  /* ============================ 工具函数 ============================== */

  /** HTML 转义 */
  function esc(s) {
    s = (s === null || s === undefined) ? '' : String(s);
    return s.replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  /** 是否含中文 / 日文字符（汉字、假名、片假名扩展、全角片假名） */
  function hasCJK(s) {
    return /[\u4e00-\u9fff\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/.test(String(s || ''));
  }

  /** 标题首字符（用于封面色块占位） */
  function firstChar(s) {
    s = (s || '').trim();
    return s ? s.charAt(0) : '?';
  }

  /** 由字符串生成稳定色相，得到封面色（cover 为 null 时的占位色块） */
  function coverColor(str) {
    var h = 0;
    var s = str || '';
    for (var i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) % 360;
    }
    return 'hsl(' + h + ', 52%, 42%)';
  }

  /** 分钟 -> "Xh Ym"（整点只显示 h，不足 1 小时显示 m）。
   * 0 分钟显示「—」而不是 0m：Xbox 接口不提供游玩时长（恒为 0），
   * 显示 0m 会被误读成"玩过 0 分钟"，显示 — 才是"没有这项数据"。 */
  function formatMinutes(min) {
    min = Math.round(min || 0);
    if (min <= 0) return '—';
    var h = Math.floor(min / 60);
    var m = min % 60;
    if (h > 0) {
      return m > 0 ? (h + 'h ' + m + 'm') : (h + 'h');
    }
    return m + 'm';
  }

  /** ISO8601 -> "YYYY-MM-DD" */
  function datePart(iso) {
    if (!iso) return '—';
    return String(iso).slice(0, 10);
  }

  /** 取平台元数据（带兜底） */
  function getPlatform(id) {
    for (var i = 0; i < DATA.platforms.length; i++) {
      if (DATA.platforms[i].id === id) return DATA.platforms[i];
    }
    return { id: id, name: id, type: 'custom', color: '#7f8c8d' };
  }

  /* ============================ 实时聚合 ============================== */

  /**
   * 聚合单款游戏的跨端数据。
   * 返回 { total, first, last, achTotal, achUnlocked, items }
   */
  function aggGame(game) {
    var total = 0, first = null, last = null;
    var achTotal = 0, achUnlocked = 0, items = [], seen = {};
    var pctWeighted = 0, pctWeight = 0, maxPct = 0;
    game.platforms.forEach(function (p) {
      total += p.totalMinutes || 0;
      if (p.firstPlayedAt && (first === null || p.firstPlayedAt < first)) first = p.firstPlayedAt;
      if (p.lastPlayedAt && (last === null || p.lastPlayedAt > last)) last = p.lastPlayedAt;
      achTotal += p.achievements.total || 0;
      achUnlocked += p.achievements.unlocked || 0;
      var t = p.achievements.total || 0;
      var pc = achPct(p.achievements.unlocked || 0, t, p);
      if (t > 0) { pctWeighted += pc * t; pctWeight += t; }
      if (pc > maxPct) maxPct = pc;
      (p.achievements.items || []).forEach(function (it) {
        if (!seen[it.name]) { seen[it.name] = 1; items.push(it); }
      });
    });
    return {
      total: total, first: first, last: last,
      achTotal: achTotal, achUnlocked: achUnlocked, items: items,
      pct: pctWeight ? Math.round(pctWeighted / pctWeight) : maxPct
    };
  }

  /**
   * 成就完成度（%）：
   * 常规算法 = 已解锁 / 总数；
   * Xbox 的 totalAchievements 字段不可靠（经常返回 0，但 unlocked 和官方百分比是好的），
   * 此时改用 Xbox 官方自带的 percentComplete（按成就分数算的完成度，准确）。
   */
  function achPct(unlocked, total, p) {
    if (total > 0) return Math.round(unlocked / total * 100);
    var extra = (p && p.extra) ? Number(p.extra.percentComplete) : 0;
    return extra || 0;
  }

  /** 成就数量文案：n/总数；总数未知（Xbox 字段为 0）时显示 n/– */
  function achCountText(unlocked, total) {
    return (unlocked || 0) + '/' + (total > 0 ? total : '–');
  }

  /** 平台时长分布（标准数据，仅含有用过的平台，按分钟降序；口径同 KPI 的 stdEligibleGames） */
  function platformDistribution() {
    var map = {};
    stdEligibleGames().forEach(function (row) {
      (row.g.sources || []).forEach(function (src) {
        var pid = src.platform || '';
        map[pid] = (map[pid] || 0) + (src.totalMinutes || 0);
      });
    });
    var rows = Object.keys(map).map(function (pid) {
      var meta = stdPlatMeta(pid);
      // 展示名/色优先沿用平台元数据字典（仅 UI 文案，非游戏数据源），没有再兜底到 meta
      var pl = null;
      for (var i = 0; i < (DATA.platforms || []).length; i++) {
        if (DATA.platforms[i].id === pid) { pl = DATA.platforms[i]; break; }
      }
      return { platform: { id: pid, name: (pl && pl.name) || meta.name, color: (pl && pl.color) || meta.color }, minutes: map[pid] };
    }).filter(function (r) { return r.minutes > 0; });
    rows.sort(function (a, b) { return b.minutes - a.minutes; });
    return rows;
  }

  /** 取某周一（ISO 周一）的日期字符串 */
  function mondayOf(dateStr) {
    var d = new Date(dateStr + 'T00:00:00Z');
    var day = d.getUTCDay();              // 0=周日 .. 6=周六
    var diff = (day === 0) ? -6 : (1 - day);
    d.setUTCDate(d.getUTCDate() + diff);
    return d;
  }

  function weekKey(dateStr) {
    return mondayOf(dateStr).toISOString().slice(0, 10);
  }

  /** 近 12 个有数据的周（按周一聚合总分钟） */
  function weeklyBuckets() {
    var map = {};
    DATA.games.forEach(function (g) {
      g.platforms.forEach(function (p) {
        (p.timeRecords || []).forEach(function (r) {
          var k = weekKey(r.date);
          map[k] = (map[k] || 0) + (r.minutes || 0);
        });
      });
    });
    var keys = Object.keys(map).sort();
    var last = keys.slice(-12);
    return last.map(function (k) {
      var m = new Date(k + 'T00:00:00Z');
      var label = (m.getUTCMonth() + 1) + '/' + m.getUTCDate();
      return { key: k, minutes: map[k], label: label };
    });
  }

  /** 出现数据的年份（升序） */
  function yearsWithData() {
    var set = {};
    DATA.games.forEach(function (g) {
      g.platforms.forEach(function (p) {
        (p.timeRecords || []).forEach(function (r) {
          set[String(r.date).slice(0, 4)] = 1;
        });
      });
    });
    return Object.keys(set).sort();
  }

  /** 某年统计：玩过游戏数、涉及平台数、该年总分钟 */
  function yearStats(year) {
    var gamesPlayed = {}, platformsSet = {}, total = 0;
    DATA.games.forEach(function (g) {
      var played = false;
      g.platforms.forEach(function (p) {
        (p.timeRecords || []).forEach(function (r) {
          if (String(r.date).slice(0, 4) === year) {
            played = true;
            total += (r.minutes || 0);
            platformsSet[p.platform] = 1;
          }
        });
      });
      if (played) gamesPlayed[g.id] = 1;
    });
    return {
      gameCount: Object.keys(gamesPlayed).length,
      platformCount: Object.keys(platformsSet).length,
      total: total
    };
  }

  /**
   * 标准数据「有效游戏」清单：KPI / 最近在玩 等生涯面板共用，保证口径一致。
   * 读 window.GAME_DATA_STANDARD，人工层 hidden/category 手改永远赢（同 standard_view.js）。
   * 与游戏库「全部」页签同口径：隐藏项、应用（category=app）、非单机手机不计入；手机单机（category=solo）计入。
   * 每款游戏返回 { g, s }，s = sources[0]（当前每款只有一条 source）。
   */
  function stdEligibleGames() {
    var ALL = window.GAME_DATA_STANDARD || [];
    var MARKS = CUSTOM_MARKS || {};
    var out = [];
    ALL.forEach(function (g) {
      var s = (g.sources && g.sources[0]) || {};
      var m = MARKS[(s.platform || '') + ':' + (s.externalId || '')] || {};
      var hidden = m.hidden !== undefined ? !!m.hidden : (s.hidden === true);
      var category = (m.category !== undefined && m.category !== '') ? m.category : s.category;
      if (hidden || category === 'app' || (s.platform === 'phone' && category !== 'solo')) return;
      out.push({ g: g, s: s });
    });
    return out;
  }

  /** 把 ISO 时刻按北京时间取自然日 YYYY-MM-DD（标准数据时区 Asia/Shanghai） */
  function stdBjDate(iso) {
    if (!iso) return '';
    var d = new Date(new Date(iso).getTime() + 8 * 3600 * 1000);
    return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }

  /**
   * 生涯 KPI 汇总：直接读标准数据 window.GAME_DATA_STANDARD，不再经过老 DATA。
   * 有效游戏口径见 stdEligibleGames()。成就忽略 unsupported；平台数按有总时长的 platform 去重。
   */
  function computeKPIs() {
    var total = 0, achUnlocked = 0, achTotal = 0;
    var platforms = {};
    var list = stdEligibleGames();
    list.forEach(function (row) {
      (row.g.sources || []).forEach(function (src) {
        total += (src.totalMinutes || 0);
        var a = src.achievements || {};
        if (!a.unsupported) {
          achUnlocked += (a.unlocked || 0);
          achTotal += (a.total || 0);
        }
        if ((src.totalMinutes || 0) > 0) platforms[src.platform] = 1;
      });
    });
    return {
      games: list.length,
      total: total,
      achUnlocked: achUnlocked,
      achTotal: achTotal,
      platforms: Object.keys(platforms).length
    };
  }

  /* ============================ 小部件构建 ============================ */

  function kpiCard(label, value, sub, foot) {
    return '<div class="kpi"><div class="k-label">' + esc(label) + '</div>' +
      '<div class="k-value">' + value + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>' +
      '<div class="k-sub">' + esc(foot || '') + '</div></div>';
  }

  function metaCell(k, v, sub) {
    return '<div class="meta-cell"><div class="k">' + esc(k) + '</div>' +
      '<div class="v">' + v + (sub ? ' <small style="font-size:12px;color:var(--text-1)">' + esc(sub) + '</small>' : '') + '</div></div>';
  }

  function yearCell(k, v, sub) {
    return '<div class="year-cell"><div class="k">' + esc(k) + '</div>' +
      '<div class="v">' + v + (sub ? '<small> ' + esc(sub) + '</small>' : '') + '</div></div>';
  }

  /* ============================ 游戏库页面 ============================ */

  var currentPlatform = 'all';
  var currentSort = 'lastPlayed';   // lastPlayed | playtime | achievements | title
  var ninYearFilter = '';           // 任天堂列表「按首次游玩年份」筛选（'' = 全部）
  var beatenFilter = '';            // '' = 全部游戏 | 'beaten' = 已通关 | 'playing' = 未通关（value 是内部标识，不改）

  /** 封面 HTML：有图用图（图挂了露出首字母色块），没图用首字母色块 */
  /**
   * 成就全收集了吗（任一平台满成就就算）。
   * 适用于所有平台，不只 RA —— Steam / Xbox 的 100% 游戏也该有金框。
   */
  function isFullAchievement(game) {
    var ps = game.platforms || [];
    for (var i = 0; i < ps.length; i++) {
      var a = ps[i].achievements;
      if (a && a.total > 0 && (a.unlocked || 0) === a.total) return true;
    }
    return false;
  }

  /** 已通关徽章：RA 官方 extra.awardState === 'beaten'，或用户手打的自定义标记 finished。
   * 两者共用 Retro 页签那套绿框 + 成就条右侧绿勾，已通关不再单独挂文字角标。
   * mastered（已精通）不走这里 —— 它有满成就金框，金框优先。 */
  function isBeatenAward(game) {
    var ps = game.platforms || [];
    for (var i = 0; i < ps.length; i++) {
      var ex = ps[i].extra || {};
      if (ex.awardState === 'beaten' || ex.customStatus === 'finished') return true;
    }
    return false;
  }

  // 「已通关」筛选用：除视觉上的绿框/绿勾口径（beaten / finished）外，
  // 也把 RA 精通 mastered 算进来，与统计页 :796-798 的「通关 = beaten + mastered」对齐。
  // 视觉仍由 isBeatenAward() 决定 —— mastered 是满成就金框，优先级最高，不显示绿勾。
  // 「未通关」筛选取本函数的反集，两个筛选项互斥且合起来等于全部游戏。
  function isClearedGame(game) {
    var ps = game.platforms || [];
    for (var i = 0; i < ps.length; i++) {
      var ex = ps[i].extra || {};
      if (ex.awardState === 'beaten' || ex.awardState === 'mastered' || ex.customStatus === 'finished') return true;
    }
    return false;
  }

  function coverHtml(game, big) {
    var color = coverColor(game.title);
    var full = isFullAchievement(game);
    var beaten = !full && isBeatenAward(game);
    // 手机图标是 144×144 的透明 PNG（圆角已烘在图里）→ 底色用白，别让随机色块从圆角漏出来
    var isPh = !!phoneEntry(game);
    // 框：满成就金框 > 已通关绿框 > 无框；星星/勾都不放封面上（放成就进度条右边）
    var coverTitle = full ? ' title="成就已全收集（100%）"'
      : (beaten ? ' title="已通关"' : '');
    // 自定义标记角标：已通关走绿框/绿勾，不重复挂文字条；以后新增的其它状态才用角标
    var cm = customMarkOf(game);
    var cmBadge = (cm && cm.status && cm.status !== 'finished')
      ? '<i class="cm-badge" style="background:' + esc((customStatusDef(cm.status) || {}).color || '#888780') + '">'
        + esc((customStatusDef(cm.status) || {}).label || cm.status) + '</i>'
      : '';
    return '<div class="cover' + (big ? ' big' : '') + (full ? ' full' : '') + (beaten ? ' beaten' : '') + (isPh ? ' ph' : '') +
      '" style="background:' + (isPh ? '#fff' : color) + '"' + coverTitle + '>' +
      '<span>' + esc(firstChar(game.title)) + '</span>' +
      (game.cover ? '<img src="' + esc(game.cover) + '" alt="" onerror="this.remove()">' : '') +
      cmBadge +
      '</div>';
  }

  function sortGames(games) {
    var sorters = {
      lastPlayed: function (a, b) {
        var la = aggGame(a).last || '', lb = aggGame(b).last || '';
        if (la === '' && lb === '') return (b.totalPlaytimeMinutes || 0) - (a.totalPlaytimeMinutes || 0);
        if (la === '') return 1;               // 没有时间的排最后
        if (lb === '') return -1;
        return lb.localeCompare(la);
      },
      playtime: function (a, b) { return (b.totalPlaytimeMinutes || 0) - (a.totalPlaytimeMinutes || 0); },
      achievements: function (a, b) {
        var pa = (a.agg && a.agg.pct != null) ? a.agg.pct : aggGame(a).pct;
        var pb = (b.agg && b.agg.pct != null) ? b.agg.pct : aggGame(b).pct;
        return pb - pa;
      },
      title: function (a, b) { return String(a.title).localeCompare(String(b.title), 'zh-Hans-CN'); }
    };
    games.sort(sorters[currentSort] || sorters.lastPlayed);
  }

  function buildGameRow(game) {
    var a = aggGame(game);
    var row = document.createElement('div');
    row.className = 'game-row';

    var platTags = game.platforms.map(function (p) {
      var pl = getPlatform(p.platform);
      return '<span class="p-tag" style="background:' + pl.color + '">' + esc(pl.name) + '</span>';
    }).join('');

    var icons = a.items.slice(0, 8).map(function (it) {
      return '<span class="ach-dot ' + (it.unlockedAt ? 'on' : '') + '"></span>';
    }).join('');

    var pct = a.pct || 0;
    var achText = achCountText(a.achUnlocked, a.achTotal);
    var genreSub = (game.genres && game.genres.length) ? game.genres.slice(0, 2).join(' / ') : '';

    // 任天堂全平台没有成就系统：那一栏不显示「成就 0/0」，改显示游玩天数（用户 2026-10-19 定）
    // 手机同理，但手机更有意义的是一天平均多久 → 显示「有记录 N 天 / 日均 X 分钟」
    var isPhoneEntry = game.platforms.some(function (p) { return p.platform === 'phone'; });
    var fullAch = isFullAchievement(game);   // 满成就（金框/金星）优先级最高，压过通关绿勾
    var achBlock;
    if (isPhoneEntry && !gameHasAchievements(game)) {
      var pex = (game.platforms[0] || {}).extra || {};
      achBlock = '<div class="ach-block no-ach">' +
        '<div class="ach-top"><span>有记录 <b>' + (pex.totalPlayedDays || 0) + '</b> 天</span>' +
        '<span class="na-tag">日均 ' + (pex.avgMinutes || 0) + ' 分钟</span></div>' +
        '<div class="ach-bar-row"><div class="ach-bar na" title="手机只记录使用时长，没有成就系统"></div>' +
          (!fullAch && isBeatenAward(game) ? '<i class="ach-beaten" title="已通关">✓</i>' : '') + '</div>' +
        '<div class="ach-icons"></div></div>';
    } else if (!gameHasAchievements(game)) {
      // PC / 模拟器没有成就数据：那一栏改显示更有意义的数字（PC=启动次数，模拟器=来源）
      // 任天堂仍然显示游玩天数（游戏日历是它的主战场）
      var p0 = (game.platforms[0] || {});
      var pex0 = p0.extra || {};
      var topSpan, tagTxt, tipTxt;
      if (p0.platform === 'pc') {
        topSpan = '启动 <b>' + (pex0.playCount || 0) + '</b> 次';
        // 来源为空 /「未标注」时不显示右侧标签（与标准页口径一致）
        tagTxt = (pex0.sourceGroup && pex0.sourceGroup !== '未标注') ? pex0.sourceGroup : '';
        tipTxt = 'Playnite 记录的分组';
      } else if (isEmuPlatform(p0.platform)) {
        topSpan = '来源 <b>' + esc(pex0.sourceZh || '模拟器') + '</b>';
        tagTxt = '模拟器计数';
        tipTxt = '来自本地模拟器计数器，没有成就数据';
      } else {
        topSpan = '游玩 <b>' + gamePlayDays(game) + '</b> 天';
        tagTxt = '本平台无成就';
        tipTxt = '任天堂全平台都没有成就系统';
      }
      achBlock = '<div class="ach-block no-ach">' +
        '<div class="ach-top"><span>' + topSpan + '</span>' +
        (tagTxt ? '<span class="na-tag">' + esc(tagTxt) + '</span>' : '') + '</div>' +
        '<div class="ach-bar-row"><div class="ach-bar na" title="' + tipTxt + '"></div>' +
          (!fullAch && isBeatenAward(game) ? '<i class="ach-beaten" title="已通关">✓</i>' : '') + '</div>' +
        '<div class="ach-icons"></div></div>';
    } else {
      achBlock = '<div class="ach-block">' +
        '<div class="ach-top"><span>成就 ' + achText + '</span><span>' + pct + '%</span></div>' +
        '<div class="ach-bar-row">' +
          '<div class="ach-bar"><i style="width:' + pct + '%"></i></div>' +
          (fullAch ? '<i class="ach-star" title="成就已全收集（100%）">★</i>' : '') +
          (!fullAch && isBeatenAward(game) ? '<i class="ach-beaten" title="已通关">✓</i>' : '') +
        '</div>' +
        '<div class="ach-icons">' + icons + '</div>' +
        '</div>';
    }

    row.innerHTML =
      coverHtml(game) +
      '<div class="g-title">' + esc(game.title) + '<span class="g-sub">' + esc(genreSub) + '</span></div>' +
      '<div class="platform-tags">' + platTags + '</div>' +
      '<div class="time">' + formatMinutes(a.total) + ' <small>合计</small></div>' +
      achBlock +
      '<div class="last-played">' + (a.last ? datePart(a.last) : '—') + '</div>';

    row.addEventListener('click', function () { openDetail(game); });
    return row;
  }

  /**
   * 游戏库页签：**一行搞定** —— 「全部」+ 各平台。
   * 「全部」= 所有已接入平台的数据合并展示；
   * 点 Steam / Xbox = 只看那个平台的数据（按每个游戏的平台标记筛回各自数据源）；
   * 还没接入的平台（Switch / PSN…）灰着排在后面，点了跳「导入」页。
   */
  /**
   * 最近游玩横幅（参照 Exophase，用户 2026-10-18 提出）：
   * 取「最近在玩且有封面」的一款游戏 —— 封面图大幅模糊当横幅背景（竖图拉宽会糊，
   * 糊了正好当氛围色块），前景叠一张清晰小封面 + 游戏信息，点击打开详情。
   * 没有可用封面时整个横幅隐藏，不占位置。
   */
  function renderHero() {
    var el = document.getElementById('library-hero');
    if (!el) return;
    var best = null, bestLast = '';
    // 跟着页签走：手机页签横幅从手机应用里挑，其余页签不含手机应用
    // 「已通关 / 未通关」筛选只作用于下方游戏列表，横幅仍取全池最近游玩（有意设计，不随筛选变）
    var pool = displayPool();
    // 手机页签优先展示「游戏」，没有合适的再退回应用（用户 2026-10-20 定）——
    // 微信、B站这类每天都有使用记录，不优先的话横幅永远是应用
    if (inPhoneScope()) {
      var phoneGames = pool.filter(function (g) {
        var k = (((g.platforms || [])[0] || {}).extra || {}).categoryKey;
        return k === 'game' || k === 'solo';
      });
      if (phoneGames.length) pool = phoneGames;
    }
    pool.forEach(function (g) {
      if (!g.cover) return;                       // 横幅靠封面图，没封面的不参选
      var last = aggGame(g).last || '';
      if (!last) return;
      if (last > bestLast) { bestLast = last; best = g; }
    });
    if (!best) { el.className = 'hero hero-none'; el.innerHTML = ''; return; }

    var a = aggGame(best);
    var full = isFullAchievement(best);
    var heroBeaten = !full && isBeatenAward(best);
    var coverInner = '<span>' + esc(firstChar(best.title)) + '</span>' +
      (best.cover ? '<img src="' + esc(best.cover) + '" alt="" onerror="this.remove()">' : '');
    el.className = 'hero';
    el.innerHTML =
      '<div class="hero-inner">' +
        '<div class="hero-cover' + (full ? ' full' : '') + (heroBeaten ? ' beaten' : '') + '" style="background:' + coverColor(best.title) + '"' +
          (full ? ' title="成就已全收集（100%）"' : (heroBeaten ? ' title="已通关"' : '')) + '>' + coverInner + '</div>' +
        '<div>' +
          '<div class="hero-label">最近游玩</div>' +
          '<div class="hero-title">' + esc(best.title) + '</div>' +
          '<div class="hero-meta">' +
            '<span class="p-tag" style="background:' + getPlatform((best.platforms[0] || {}).platform).color + '">' +
              esc(gameSourceLabel(best) || getPlatform((best.platforms[0] || {}).platform).name) + '</span>' +
            '<span>总时长 <b>' + formatMinutes(a.total) + '</b></span>' +
            (gameHasAchievements(best)
              ? '<span>成就 <b>' + achCountText(a.achUnlocked, a.achTotal) + '</b>（' + a.pct + '%）</span>'
              : '') +
            '<span>最后游玩 <b>' + datePart(a.last) + '</b></span>' +
          '</div>' +
        '</div>' +
      '</div>';
    el.onclick = function () { openDetail(best); };
  }

  /** 某个数据源里「真的有游戏」的平台（按该数据自己的平台表顺序） */
  function sourcePlatforms(src) {
    var d = sourceData(src);
    if (!d) return [];
    var map = {};
    d.games.forEach(function (g) {
      (g.platforms || []).forEach(function (p) { map[p.platform] = (map[p.platform] || 0) + 1; });
    });
    return (d.platforms || [])
      .filter(function (pl) { return map[pl.id]; })
      .map(function (pl) { return { id: pl.id, name: pl.name, count: map[pl.id] }; });
  }

  /** 一个数据源包含多台主机时（目前只有 RA），把它的平台 id 归到一组 */
  var PLATFORM_GROUPS = {};   // 组 id（= SOURCES[x].platform）→ [平台 id]
  var GROUP_SUBTABS = {};     // 组 id → 子页签数组

  /** 平台 id 是否属于 RA（ra-nes / ra-gba / …） */
  function isRaPlatform(id) { return String(id || '').indexOf('ra-') === 0; }

  /** 平台 id 是否属于模拟器页签（emu-wii / emu-arc / …，与 RA 多主机同构） */
  function isEmuPlatform(id) { return String(id || '').indexOf('emu-') === 0; }

  /** 游戏是否属于某个页签（页签可能是「一台主机」，也可能是「一整个多主机数据源」） */
  function matchesPlatform(game, pid) {
    if (pid === 'all') return true;
    // 手机类别子页签：phone:game / phone:app（数据自带 category，用户 2026-10-20 定）
    if (pid.indexOf('phone:') === 0) {
      var want = pid.slice(6);
      return (game.platforms || []).some(function (p) {
        return p.platform === 'phone' && ((p.extra || {}).categoryKey === want);
      });
    }
    var group = PLATFORM_GROUPS[pid];
    if (group) {
      return (game.platforms || []).some(function (p) { return group.indexOf(p.platform) >= 0; });
    }
    return (game.platforms || []).some(function (p) { return p.platform === pid; });
  }

  /**
   * RA 概览条（用户 2026-10-19 选的形态）：只在看 RA 数据时出现。
   * 数据全部来自 data_ra.js，不联网、不额外请求（RA 是小站，一次都不去打扰）。
   */
  function renderRaOverview(activeGroup) {
    var el = document.getElementById('ra-overview');
    if (!el) return;
    var inRa = isRaPlatform(currentPlatform) || currentPlatform === 'retroachievements';
    var d = window.GAME_DATA_RETRO;
    if (!inRa || !d || !d.games || !d.games.length) { el.className = ''; el.innerHTML = ''; return; }

    var meta = d.meta || {};
    var achU = 0, achT = 0, minutes = 0, timed = 0, beaten = 0, mastered = 0;
    var hosts = {};
    d.games.forEach(function (g) {
      (g.platforms || []).forEach(function (p) {
        achU += p.achievements.unlocked || 0;
        achT += p.achievements.total || 0;
        minutes += p.totalMinutes || 0;
        if (p.totalMinutes > 0) timed += 1;
        var ex = p.extra || {};
        var st = ex.awardState;
        // 通关数也认手打的「已通关」标记（与 isBeatenAward 同口径）；mastered 优先，不重复计数
        if (st === 'mastered') mastered += 1;
        else if (st === 'beaten' || ex.customStatus === 'finished') beaten += 1;
        hosts[p.platform] = (hosts[p.platform] || 0) + 1;
      });
    });
    var hostRows = Object.keys(hosts).map(function (pid) {
      return { pl: getPlatform(pid), n: hosts[pid] };
    }).sort(function (a, b) { return b.n - a.n; });

    var stat = function (label, value, tip) {
      return '<div class="ra-stat" title="' + esc(tip || '') + '"><div class="ra-sv">' + value + '</div>' +
        '<div class="ra-sl">' + esc(label) + '</div></div>';
    };
    el.className = 'ra-overview';
    el.innerHTML =
      '<div class="ra-head"><span class="ra-title">RetroAchievements · 老游戏档案</span>' +
        '<span class="ra-user">' + esc(d.ownerId || '') + (meta.siteRank ? ' · 站排名 ' + esc(meta.siteRank) : '') + '</span>' +
        (meta.updatedAt ? '<span class="ra-time">数据更新于 ' + esc(String(meta.updatedAt).slice(0, 10)) + '</span>' : '') +
      '</div>' +
      '<div class="ra-stats">' +
        stat('游戏', d.games.length, 'RA 上有过进度的游戏总数') +
        stat('成就', achU + '<small>/' + achT + '</small>', '已解锁 / 总成就数') +
        (meta.points ? stat('点数', meta.points + '<small>点</small>', meta.trueRatio ? ('TrueRatio ' + meta.trueRatio) : '') : '') +
        // 通关数 = beaten + mastered（精通的游戏也一定通关了），精通数单独小字标注
        stat('通关', (beaten + mastered) + (mastered ? '<small>含精通 ' + mastered + '</small>' : ''), 'RA 判定为 beaten / mastered，或手动标记已通关的游戏数') +
        stat('主机', hostRows.length, '覆盖的老主机 / 掌机数量') +
        (meta.averageCompletion ? stat('平均完成度', esc(meta.averageCompletion), 'RA 官方口径') : '') +
        (timed ? stat('已记录时长', formatMinutes(minutes), timed + ' 款游戏有 RA 记录的游玩时长') : '') +
      '</div>' +
      '<div class="ra-hosts">' + hostRows.map(function (r) {
        return '<span class="p-tag" style="background:' + r.pl.color + '">' + esc(r.pl.name) + ' <b>' + r.n + '</b></span>';
      }).join('') + '</div>';
  }

  /* ============================ 游玩日历 ==============================
   * 任天堂没有成就系统，详情页那个位置改成「这款游戏的游玩日历」（用户 2026-10-19 定）。
   * 游戏库顶部再放一个「总日历」：所有任天堂游戏按天汇总（每天玩了几小时）。
   * 数据来自 data_nintendo_calendar.js：
   *   NINTENDO_PLAY_DAYS  —— { titleId: [['2026-10-17', 分钟], …] }
   *   NINTENDO_DAILY_TOTAL—— { '2026-10-17': 分钟 }（全部游戏汇总）
   * ================================================================ */

  /** 单款月历当前浏览的月份：externalId → 'YYYY-MM'（总览是柱状图，不需要记月份） */
  var gameMonth = {};

  function todayMonth() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  /** 'YYYY-MM' 加减一个月 */
  function shiftMonth(ym, delta) {
    var m = /^(\d{4})-(\d{2})$/.exec(ym || todayMonth());
    if (!m) return todayMonth();
    var y = Number(m[1]), mo = Number(m[2]) - 1 + delta;
    y += Math.floor(mo / 12);
    mo = ((mo % 12) + 12) % 12;
    return y + '-' + String(mo + 1).padStart(2, '0');
  }

  /** 有记录的最晚一个月（打开日历时默认停在那儿，而不是空白的当月） */
  function latestMonthOf(map) {
    var keys = Object.keys(map || {});
    if (!keys.length) return todayMonth();
    keys.sort();
    return keys[keys.length - 1].slice(0, 7);
  }

  /**
   * 画一个月柱状图（2026-10-20 改版：格子月历天生只有 7 列宽，在宽弹窗里缩成
   * 一小块、手机上又太小 —— 换成「这个月每天一根柱子」，与主页
   * 「Nintendo·游玩日历」同一套视觉，宽度自适应，手机端也清晰）。
   * @param map  { 'YYYY-MM-DD': 分钟 }
   * @param ym   'YYYY-MM'
   * @param opts { navId }
   */
  function monthBarsHtml(map, ym, opts) {
    opts = opts || {};
    var verb = opts.verb || '玩了';
    var m = /^(\d{4})-(\d{2})$/.exec(ym);
    var y = m ? Number(m[1]) : new Date().getFullYear();
    var mo = m ? Number(m[2]) - 1 : new Date().getMonth();
    var mm = String(mo + 1).padStart(2, '0');
    var daysInMonth = new Date(y, mo + 1, 0).getDate();
    var total = 0, active = 0, max = 0, maxDay = 0, d, key, min;
    for (d = 1; d <= daysInMonth; d++) {
      key = y + '-' + mm + '-' + String(d).padStart(2, '0');
      min = map[key] || 0;
      total += min;
      if (min) { active += 1; if (min > max) { max = min; maxDay = d; } }
    }
    var H = 96, bars = '';
    for (d = 1; d <= daysInMonth; d++) {
      key = y + '-' + mm + '-' + String(d).padStart(2, '0');
      min = map[key] || 0;
      var h = min ? Math.max(5, Math.round(min / max * H)) : 3;
      var tip = key + ' · ' + (min ? verb + ' ' + formatMinutes(min) : '没用');
      bars += '<div class="gcal-col" title="' + esc(tip) + '">' +
        '<div class="gcal-bar' + (min ? '' : ' zero') + '" style="height:' + h + 'px"></div>' +
        '<span class="gcal-l">' + (d === 1 || d % 5 === 0 ? d : '') + '</span>' +
      '</div>';
    }
    return '<div class="cal-wrap">' +
      '<div class="cal-head">' +
        '<button class="cal-nav" data-cal-nav="' + esc(opts.navId || '') + '" data-delta="-1">‹</button>' +
        '<span class="cal-title">' + y + ' 年 ' + (mo + 1) + ' 月</span>' +
        '<button class="cal-nav" data-cal-nav="' + esc(opts.navId || '') + '" data-delta="1">›</button>' +
        '<span class="cal-sum">' + (active ? (verb + ' ' + active + ' 天 · 共 ' + formatMinutes(total)) : '这个月没有记录') + '</span>' +
      '</div>' +
      '<div class="gcal-row">' + bars + '</div>' +
      '<div class="day-hint">' + (active
        ? ('柱高 = 当天时长 · 最多一天 ' + formatMinutes(max) + '（' + (mo + 1) + ' 月 ' + maxDay + ' 日）')
        : '这个月一天都没用。') + '</div>' +
    '</div>';
  }

  /**
   * 总日历改用柱状图（用户 2026-10-19：月历放在宽卡片里显得空）。
   * 最近 N 天，每天一根柱子，高度 = 当天时长；没玩的日子一根矮灰点。
   * 31 天不算长——横着排一天一根，正好利用卡片宽度；90 天也塞得下。
   */
  var nintendoRange = 30;      // 总日历显示最近多少天（30 / 90）
  var nintendoDayKey = null;   // 点进去看明细的那一天（'YYYY-MM-DD'）
  var nintendoDayScope = null; // 上面这天是「哪个页签」点的（换页签要清掉）

  /**
   * 哪些页签在列表顶部显示「总日历」：任天堂全家族 + PC（2026-11-13 接 GameActivity 逐次会话）。
   * 手机刻意不做总日历（用户 2026-10-20 定：天天用，柱子全是满的没信息量），但详情页有。
   */
  function calendarPlatform() {
    if (isNintendoPlatform(currentPlatform) || currentPlatform === 'nintendo') return 'nintendo';
    if (currentPlatform === 'pc') return 'pc';
    return null;
  }

  /** 当前总日历里，一条 platform 记录算不算数 */
  function calendarRecordMatches(p) {
    var scope = calendarPlatform();
    if (scope === 'nintendo') return isNintendoPlatform(p.platform);
    if (scope === 'pc') return p.platform === 'pc';
    return false;
  }

  function dailyBarsHtml(map, days) {
    var cols = [], total = 0, active = 0, max = 0;
    var base = new Date();
    base.setHours(0, 0, 0, 0);
    for (var i = days - 1; i >= 0; i--) {
      var dt = new Date(base.getTime() - i * 86400000);
      var mm = String(dt.getMonth() + 1).padStart(2, '0');
      var dd = String(dt.getDate()).padStart(2, '0');
      var key = dt.getFullYear() + '-' + mm + '-' + dd;
      var min = map[key] || 0;
      total += min;
      if (min) { active += 1; if (min > max) max = min; }
      cols.push({ key: key, min: min, day: dt.getDate(), mon: dt.getMonth() + 1, dow: dt.getDay() });
    }
    var bars = cols.map(function (c) {
      var h = max ? Math.max(4, Math.round(c.min / max * 100)) : 4;
      // 标签：每月 1 号必标，其余每周一标一次（90 天也不会挤成一团）
      var showLabel = (c.day === 1) || (c.dow === 1) || (days <= 30 && c.day % 5 === 0);
      return '<div class="dbar-col' + (nintendoDayKey === c.key ? ' picked' : '') + '"' +
        ' data-ns-day="' + c.key + '"' +
        ' title="' + esc(c.key + ' · ' + (c.min ? formatMinutes(c.min) + '（点一下看玩了什么）' : '没玩')) + '">' +
        '<div class="dbar' + (c.min ? '' : ' zero') + '" style="height:' + (c.min ? h : 3) + 'px"></div>' +
        '<span class="dbar-l">' + (showLabel ? c.day : '') + '</span></div>';
    }).join('');

    return '<div class="dbar-legend">' +
        '<span>最近 ' + days + ' 天玩了 ' + active + ' 天 · 共 ' + formatMinutes(total) +
        (max ? ' · 最多一天 ' + formatMinutes(max) : '') + '</span>' +
        '<span class="dbar-toggle">' +
          '<button class="cal-nav rng' + (nintendoRange === 30 ? ' on' : '') + '" data-ns-range="30">30 天</button>' +
          '<button class="cal-nav rng' + (nintendoRange === 90 ? ' on' : '') + '" data-ns-range="90">90 天</button>' +
        '</span>' +
      '</div>' +
      '<div class="dbar-row">' + bars + '</div>' +
      dayDetailHtml();
  }

  /**
   * 点某一天 → 列出那天玩了哪些游戏、各玩多久。
   * 总览柱状图看得出「哪天肝了」，但看不出玩的是什么，所以补这一层。
   */
  function nintendoDayGames(dateKey) {
    var out = [];
    if (!calendarPlatform()) return out;
    (DATA.games || []).forEach(function (g) {
      if (!matchesPlatform(g, currentPlatform)) return;
      (g.platforms || []).forEach(function (p) {
        if (!calendarRecordMatches(p)) return;
        var m = gameDailyMap(p);       // 任天堂走总表，PC / 手机走 extra.daily，通用
        if (m[dateKey]) out.push({ game: g, p: p, minutes: m[dateKey] });
      });
    });
    out.sort(function (a, b) { return b.minutes - a.minutes; });
    return out;
  }

  function dayDetailHtml() {
    if (!nintendoDayKey) return '<div class="day-hint">点上面任意一天，看那天具体玩了什么</div>';
    var rows = nintendoDayGames(nintendoDayKey);
    if (!rows.length) {
      return '<div class="day-panel"><div class="day-head">' +
        '<span class="day-date">' + esc(nintendoDayKey) + '</span>' +
        '<span class="day-total">这天没有游玩记录</span>' +
        '<button class="day-close" data-ns-dayclose="1">×</button></div></div>';
    }
    var total = rows.reduce(function (s, r) { return s + r.minutes; }, 0);
    var lis = rows.map(function (r) {
      var pl = getPlatform(r.p.platform);
      return '<div class="day-row" data-ns-game="' + esc(r.p.externalId || '') + '">' +
        '<img class="day-cover" src="' + esc(r.game.cover || '') + '" alt="" loading="lazy">' +
        '<span class="day-name">' + esc(r.game.title) + '</span>' +
        '<span class="p-tag day-pl" style="background:' + pl.color + '">' + esc(pl.name) + '</span>' +
        '<span class="day-min">' + formatMinutes(r.minutes) + '</span>' +
        '</div>';
    }).join('');
    return '<div class="day-panel">' +
      '<div class="day-head">' +
        '<span class="day-date">' + esc(nintendoDayKey) + '</span>' +
        '<span class="day-total">' + rows.length + ' 款 · 共 ' + formatMinutes(total) + '</span>' +
        '<button class="day-close" data-ns-dayclose="1">×</button>' +
      '</div>' + lis + '</div>';
  }

  /** 取「当前页签范围内」的按天汇总：{ 'YYYY-MM-DD': 分钟 } */
  function nintendoDailyMap() {
    var out = {};
    if (!calendarPlatform()) return out;
    var games = (DATA.games || []).filter(function (g) { return matchesPlatform(g, currentPlatform); });
    games.forEach(function (g) {
      (g.platforms || []).forEach(function (p) {
        if (!calendarRecordMatches(p)) return;
        var m = gameDailyMap(p);
        for (var k in m) {
          if (Object.prototype.hasOwnProperty.call(m, k)) out[k] = (out[k] || 0) + (m[k] || 0);
        }
      });
    });
    return out;
  }

  /** 单款游戏的按天记录：{ 'YYYY-MM-DD': 分钟 }（优先用标准数据 source.daily；旧静态快照兜底） */
  function gameDailyMap(p) {
    var out = {};
    // 切 SQLite 后各平台按天记录直接挂在 source.daily（已是分钟）；不再依赖旧快照 data_nintendo_calendar.js
    if (p && p.daily && typeof p.daily === 'object') {
      for (var dk in p.daily) {
        if (Object.prototype.hasOwnProperty.call(p.daily, dk) && p.daily[dk]) out[dk] = Math.round(Number(p.daily[dk]) || 0);
      }
      if (Object.keys(out).length) return out;
    }
    if (isNintendoPlatform(p.platform)) {
      var arr = (window.NINTENDO_PLAY_DAYS || {})[p.externalId];
      if (!arr) return out;
      for (var i = 0; i < arr.length; i++) out[arr[i][0]] = arr[i][1] || 0;
      return out;
    }
    var daily = (p.extra || {}).daily || {};
    for (var k in daily) {
      if (Object.prototype.hasOwnProperty.call(daily, k)) out[k] = Math.round((daily[k] || 0) / 60000);
    }
    return out;
  }

  /**
   * 详情页里的「这款游戏的游玩日历」。
   * 任天堂没有成就系统，成就列表那一块就不渲染了，由这个日历顶上（用户 2026-10-19 定）。
   */
  var gameCalCtx = null;    // 当前详情页在展示哪一款（翻月份时要重画）

  function gameCalendarHtml(p) {
    var map = gameDailyMap(p);
    if (!Object.keys(map).length) {
      return '<div class="a-desc">这款游戏没有按天记录' +
        (p.platform === 'nintendo-3ds' ? '（3DS 官方不提供日历，只能依赖活动记录；导出的活动记录里没有这款）。' : '。') +
        '</div>';
    }
    var key = String(p.externalId || '');
    if (!gameMonth[key]) gameMonth[key] = latestMonthOf(map);
    return monthBarsHtml(map, gameMonth[key], {
      navId: key,
      verb: (isNintendoPlatform(p.platform) || p.platform === 'pc') ? '玩了' : '用了',
    });
  }

  function gameCalendarSection(game) {
    // 任天堂 / PC = 游玩日历；手机 = 使用日历（用户 2026-10-20 定：手机详情页也要日历，
    // 但列表页顶部那条「总日历」不要 —— 手机天天用，柱子全是满的没信息量）
    // PC 走 extra.daily（GameActivity 逐次会话），和手机共用 gameDailyMap 的通用分支。
    var p = (game.platforms || []).filter(function (x) {
      return isNintendoPlatform(x.platform) || x.platform === 'pc';
    })[0] || phoneEntry(game);
    if (!p) return '';
    gameCalCtx = p;
    var title = (isNintendoPlatform(p.platform) || p.platform === 'pc') ? '游玩日历' : '使用日历';
    return '<div class="section-title">' + title + '</div>' +
      '<div id="game-cal-box">' + gameCalendarHtml(p) + '</div>';
  }

  function refreshGameCalendar() {
    if (!gameCalCtx) return;
    var box = document.getElementById('game-cal-box');
    if (box) box.innerHTML = gameCalendarHtml(gameCalCtx);
  }

  /** 日历交互：总览的 30/90 天切换、点某一天看明细、单款月历左右翻月（一个委托监听搞定） */
  document.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest) return;
    var rng = e.target.closest('[data-ns-range]');
    if (rng) {
      nintendoRange = Number(rng.getAttribute('data-ns-range')) || 30;
      renderNintendoOverview();
      return;
    }
    var closeBtn = e.target.closest('[data-ns-dayclose]');
    if (closeBtn) { nintendoDayKey = null; renderNintendoOverview(); return; }

    var col = e.target.closest('[data-ns-day]');
    if (col) {
      var key = col.getAttribute('data-ns-day');
      nintendoDayKey = (nintendoDayKey === key) ? null : key;   // 再点一下收起
      renderNintendoOverview();
      return;
    }


    // 明细里点某一款 → 打开这款游戏的详情页
    var grow = e.target.closest('[data-ns-game]');
    if (grow) {
      var tid = String(grow.getAttribute('data-ns-game') || '');
      var g = (DATA.games || []).filter(function (x) {
        return (x.platforms || []).some(function (p) { return String(p.externalId) === tid; });
      })[0];
      if (g) openDetail(g);
      return;
    }
    // 时间轴：加载更多（按月 +6 / 首次游玩 +1 年）/ 切换粒度 / 点某一款打开详情
    var tlm = e.target.closest('[data-tl-mode]');
    if (tlm) {
      var mv = tlm.getAttribute('data-tl-mode');
      if (mv !== tlMode) {
        tlMode = mv;
        careerTlMonths = 6; careerFirstYears = 1;   // 换粒度从头开始
        refreshTimeline();
        // 按钮高亮跟手（refreshTimeline 只重画内容区，按钮是面板头里的静态 HTML）
        [].forEach.call(document.querySelectorAll('[data-tl-mode]'), function (b) {
          b.className = 'cal-nav rng' + (b.getAttribute('data-tl-mode') === tlMode ? ' on' : '');
        });
      }
      return;
    }
    if (e.target.closest('#tl-more')) {
      // 首次游玩按年加载，按月 +6——各视图自己的步长
      if (tlMode === 'first') careerFirstYears += 1;
      else careerTlMonths += 6;
      refreshTimeline();
      return;
    }
    // Top 排行：每次展开 +10，直到全部
    if (e.target.closest('#top-more')) {
      topLimit += 10;
      refreshTop();
      return;
    }
    var btn = e.target.closest('[data-cal-nav]');
    if (!btn) return;
    var id = btn.getAttribute('data-cal-nav');
    var delta = Number(btn.getAttribute('data-delta')) || 0;
    gameMonth[id] = shiftMonth(gameMonth[id] || todayMonth(), delta);
    refreshGameCalendar();
  });

  /** 顶部「游玩日历」总览（位置同 RA 概览条）：任天堂全家族 + PC */
  function renderNintendoOverview() {
    var el = document.getElementById('nintendo-overview');
    if (!el) return;
    var cal = calendarPlatform();
    if (!cal) { el.className = ''; el.innerHTML = ''; return; }

    var map = nintendoDailyMap();
    var allKeys = Object.keys(map);
    if (!allKeys.length) { el.className = ''; el.innerHTML = ''; return; }
    // 换页签时清掉「点进去的那天」，免得明细和柱状图不是一个范围
    if (nintendoDayScope !== currentPlatform) {
      nintendoDayScope = currentPlatform;
      nintendoDayKey = null;
    }

    var totalMin = 0, dayCount = 0;
    allKeys.forEach(function (k) { totalMin += map[k]; dayCount += 1; });
    var scope = getPlatform(currentPlatform);
    var scopeName = (cal === 'pc') ? 'PC'
      : (currentPlatform === 'nintendo') ? '全部主机' : (scope ? scope.name : '');
    var calTitle = (cal === 'pc') ? 'PC · 游玩日历' : 'Nintendo · 游玩日历';

    el.className = 'nintendo-overview';
    el.innerHTML =
      '<div class="ra-head"><span class="ra-title">' + calTitle + '</span>' +
        '<span class="ra-user">' + esc(scopeName) + '</span>' +
        '<span class="ra-time">共 ' + dayCount + ' 天有记录 · 累计 ' + formatMinutes(totalMin) + '</span>' +
      '</div>' +
      dailyBarsHtml(map, nintendoRange);
  }

  function renderLibrary() {
    // 标准数据渲染器接管游戏库页：整页走 standard_view.js（唯一数据源 = 标准数据 + 人工层）。
    // 生涯/数据库/导入三页仍走本文件其余逻辑，不受影响。StdLibrary 未加载时（如脚本异常）降级到旧渲染。
    if (window.StdLibrary) {
      if (!window._stdLibMounted) { window.StdLibrary.mount(); window._stdLibMounted = true; }
      else { window.StdLibrary.render(); }
      return;
    }
    renderHero();
    var tabsEl = document.getElementById('library-tabs');
    var listEl = document.getElementById('library-list');

    // 还没有任何数据：显示引导（手机可能单独有数据，别把它漏了）
    if ((!DATA.games || DATA.games.length === 0) && !(sourceData('phone') || { games: [] }).games.length) {
      tabsEl.innerHTML = '';
      var ovEmpty = document.getElementById('ra-overview');
      if (ovEmpty) { ovEmpty.className = ''; ovEmpty.innerHTML = ''; }
      listEl.innerHTML = '<div class="placeholder"><div class="big">[ + ]</div><h2>还没有游戏数据</h2>' +
        '<p>去「导入」页连接一个平台（Steam / Xbox），把你的游戏库拉取下来。</p>' +
        '<button class="src-btn go-import" id="empty-go-import">前往导入页连接平台</button></div>';
      var go = document.getElementById('empty-go-import');
      if (go) go.addEventListener('click', function () { navigate('import'); });
      return;
    }

    // 页签：每个数据源只出「自己真的有游戏」的那些平台。
    // RA 特殊：一个数据源里游戏分属多台主机（FC/GBA/NDS…），按 ra-主机 拆成多个平台，
    // 所以额外再出一排主机子页签（用户 2026-10-19 定，和 exophase 的 RA-GBA / RA-NDS 一致）。
    PLATFORM_GROUPS = {};
    GROUP_SUBTABS = {};
    var tabs = [{ id: 'all', name: '全部', count: DATA.games.length, on: true, src: '' }];
    SOURCE_ORDER.forEach(function (s) {
      var def = SOURCES[s];
      var d = sourceData(s);
      if (!d) { tabs.push({ id: def.platform, name: def.short, count: null, on: false, src: s }); return; }
      var plats = sourcePlatforms(s);
      if (plats.length <= 1) {
        tabs.push({ id: plats.length ? plats[0].id : def.platform, name: def.short, count: d.games.length, on: true, src: s });
        return;
      }
      PLATFORM_GROUPS[def.platform] = plats.map(function (p) { return p.id; });
      tabs.push({ id: def.platform, name: def.short, count: d.games.length, on: true, src: s });
      GROUP_SUBTABS[def.platform] = [{ id: def.platform, name: '全部主机', count: d.games.length, on: true, src: s }]
        .concat(plats.map(function (p) { return { id: p.id, name: p.name, count: p.count, on: true, src: s }; }));
    });

    // 手机：一个源里全是 App，按「类别」拆子页签（用户 2026-10-20 定，形态同任天堂主机子页签）。
    // 类别来自导出文件自带的 category 字段：游戏 / 应用。
    var phoneData = sourceData('phone');
    if (phoneData && phoneData.games.length) {
      var nGame = 0, nApp = 0, nSolo = 0;
      phoneData.games.forEach(function (g) {
        var k = (((g.platforms || [])[0] || {}).extra || {}).categoryKey;
        if (k === 'solo') nSolo += 1;
        else if (k === 'game') nGame += 1;
        else nApp += 1;
      });
      GROUP_SUBTABS.phone = [
        { id: 'phone', name: '全部', count: phoneData.games.length, on: true, src: 'phone' },
        { id: 'phone:game', name: '游戏', count: nGame, on: true, src: 'phone' },
        { id: 'phone:solo', name: '单机', count: nSolo, on: true, src: 'phone' },
        { id: 'phone:app', name: '应用', count: nApp, on: true, src: 'phone' }
      ];
    }

    function tabHtml(t) {
      var active = (t.id === currentPlatform) ? ' active' : '';
      var cls = 'tab' + (t.on ? '' : ' off') + active;
      var tip = t.on ? (t.name + ' · ' + t.count + ' 款') : (t.name + ' 还没接入，点我去「导入」页连接');
      return '<button class="' + cls + '" data-pid="' + esc(t.id) + '" data-src="' + esc(t.src || '') + '" title="' + esc(tip) + '">' +
        esc(t.name) + (t.on ? '<small>' + t.count + '</small>' : '') +
        '</button>';
    }

    // 当前选中的平台属于哪个「多主机组」？属于就补一排主机子页签
    var activeGroup = null;
    Object.keys(PLATFORM_GROUPS).forEach(function (gid) {
      if (currentPlatform === gid || PLATFORM_GROUPS[gid].indexOf(currentPlatform) >= 0) activeGroup = gid;
    });
    // 手机的子页签不是「主机」，而是「类别」，单独认一下
    if (GROUP_SUBTABS.phone && (currentPlatform === 'phone' || currentPlatform.indexOf('phone:') === 0)) {
      activeGroup = 'phone';
    }

    tabsEl.innerHTML = '<div class="tabs">' + tabs.map(tabHtml).join('') + '</div>' +
      (activeGroup ? '<div class="tabs sub">' + GROUP_SUBTABS[activeGroup].map(tabHtml).join('') + '</div>' : '');

    [].forEach.call(tabsEl.querySelectorAll('.tab'), function (btn) {
      btn.addEventListener('click', function () {
        var pid = btn.getAttribute('data-pid');
        var src = btn.getAttribute('data-src');
        if (pid !== 'all' && src && !sourceData(src)) {
          // 线上只读版没有「导入页」可去：就地切到该页签，显示「该平台暂无游戏」占位（2026-10-25）
          if (window.GH_STATIC) { currentPlatform = pid; renderLibrary(); return; }
          navigate('import'); return;
        }
        currentPlatform = pid;
        renderLibrary();
      });
    });

    renderRaOverview(activeGroup);
    renderNintendoOverview();
    // 手机不做列表页总日历（用户 2026-10-20 定：手机天天用，柱子全是满的没信息量）；
    // 日历放在每个应用的详情页里（gameCalendarSection 已支持手机）。

    // 排序工具条
    var sortBar = listEl.querySelector('.sort-bar');
    if (!sortBar) {
      sortBar = document.createElement('div');
      sortBar.className = 'sort-bar';
      sortBar.innerHTML = '<span class="sort-label">排序</span>' +
        '<select id="sort-select">' +
          '<option value="lastPlayed">最近游玩</option>' +
          '<option value="playtime">总时长</option>' +
          '<option value="achievements">成就进度</option>' +
          '<option value="title">游戏名称</option>' +
        '</select>' +
        '<span class="sort-label">筛选</span>' +
        '<select id="beaten-filter">' +
          '<option value="">全部游戏</option>' +
          '<option value="beaten">已通关</option>' +
          '<option value="playing">未通关</option>' +
        '</select>';
      listEl.appendChild(sortBar);
      sortBar.querySelector('#sort-select').addEventListener('change', function (e) {
        currentSort = e.target.value;
        renderLibrary();
      });
      sortBar.querySelector('#beaten-filter').addEventListener('change', function (e) {
        beatenFilter = e.target.value;
        renderLibrary();
      });
    }
    sortBar.querySelector('#sort-select').value = currentSort;
    sortBar.querySelector('#beaten-filter').value = beatenFilter;

    // 任天堂列表专属：「按首次游玩年份」筛选（用户 2026-10-27 定，默认全部，用 firstPlayedAt 匹配）
    var isNinGroup = currentPlatform === 'nintendo' || isNintendoPlatform(currentPlatform);
    var yWrap = sortBar.querySelector('.nin-year-wrap');
    if (isNinGroup) {
      if (!yWrap) {
        yWrap = document.createElement('span');
        yWrap.className = 'nin-year-wrap';
        yWrap.innerHTML = '<span class="sort-label">首次游玩</span><select id="nin-year-select"></select>';
        sortBar.appendChild(yWrap);
        yWrap.querySelector('#nin-year-select').addEventListener('change', function (e) {
          ninYearFilter = e.target.value;
          renderLibrary();
        });
      }
    } else if (yWrap) {
      yWrap.parentNode.removeChild(yWrap);   // 切到别的页签就收起来
    }

    // 列表：手机页签用手机自己的数据池（手机应用不进「全部」，用户 2026-10-20 拍板）
    var games = displayPool().slice();
    if (currentPlatform !== 'all') {
      games = games.filter(function (g) { return matchesPlatform(g, currentPlatform); });
    }
    if (beatenFilter === 'beaten') {
      games = games.filter(function (g) { return isClearedGame(g); });
    } else if (beatenFilter === 'playing') {
      // 未通关 = 已通关的反集：没有 beaten/mastered/finished 标记的都算
      games = games.filter(function (g) { return !isClearedGame(g); });
    }

    // 年份筛选：候选年份从「当前页签里的游戏」的首次游玩时间取，倒序排（新的在前）
    if (isNinGroup) {
      var ySel = sortBar.querySelector('#nin-year-select');
      var yearsSet = {};
      games.forEach(function (g) {
        var y = ninFirstYear(g);
        if (y) yearsSet[y] = 1;
      });
      var ys = Object.keys(yearsSet).sort().reverse();
      if (ninYearFilter && ys.indexOf(ninYearFilter) < 0) ninYearFilter = '';   // 换主机子页签后该年没游戏了 → 回到全部
      ySel.innerHTML = '<option value="">全部年份</option>' + ys.map(function (y) {
        return '<option value="' + y + '"' + (y === ninYearFilter ? ' selected' : '') + '>' + y + ' 年</option>';
      }).join('');
      if (ninYearFilter) {
        games = games.filter(function (g) { return ninFirstYear(g) === ninYearFilter; });
      }
    }

    sortGames(games);

    if (games.length === 0) {
      var barEmpty = listEl.querySelector('.sort-bar');
      listEl.innerHTML = '<div class="placeholder"><div class="big">[ ]</div><h2>' +
        (beatenFilter === 'beaten' ? '没有已通关的游戏'
          : beatenFilter === 'playing' ? '没有未通关的游戏' : '该平台暂无游戏') + '</h2></div>';
      if (barEmpty) listEl.insertBefore(barEmpty, listEl.firstChild);
      appendPhoneHiddenBar(listEl);
      return;
    }

    // 保留 sort-bar，只重建游戏行
    var bar = listEl.querySelector('.sort-bar');
    listEl.innerHTML = '';
    listEl.appendChild(bar);
    games.forEach(function (g) { listEl.appendChild(buildGameRow(g)); });
    appendPhoneHiddenBar(listEl);
  }

  /* ====================== 游戏详情弹层 ====================== */

  /** 取手机的 platformPlay（不是手机条目返回 null） */
  function phoneEntry(game) {
    var arr = (game && game.platforms) || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].platform === 'phone') return arr[i];
    }
    return null;
  }

  /**
   * 手机条目专属：分类手改 + 显示 / 隐藏开关。
   * 分类（用户 2026-10-20 定）：UU加速器这类被系统填成「游戏」的，手动改成「应用」后
   * 不进游戏排行、不进「游戏」子页签。改动存 overrides.json，重新导入不覆盖。
   */
  function phoneToggleHtml(game) {
    var p = phoneEntry(game);
    if (!p) return '';
    var hidden = !!(p.extra || {}).hidden;
    var cat = (p.extra || {}).category || '应用';
    return '<div class="ph-toggle-row">' +
        '<span class="ph-cat-label">分类</span>' +
        '<span class="ph-cat-seg">' +
          '<button class="ph-cat-btn' + (cat === '游戏' ? ' active' : '') + '" data-ph-cat="游戏">游戏</button>' +
          '<button class="ph-cat-btn' + (cat === '单机' ? ' active' : '') + '" data-ph-cat="单机">单机</button>' +
          '<button class="ph-cat-btn' + (cat === '应用' ? ' active' : '') + '" data-ph-cat="应用">应用</button>' +
        '</span>' +
        '<span class="ph-toggle-tip">手改分类决定它进不进游戏排行和「游戏 / 单机」子页签</span>' +
      '</div>' +
      '<div class="ph-toggle-row">' +
        '<button class="ph-btn' + (hidden ? ' on' : '') + '" id="ph-vis-btn">' +
          (hidden ? '恢复显示' : '在列表中隐藏') +
        '</button>' +
        '<span class="ph-toggle-tip">' +
          (hidden ? '当前已隐藏，统计里也不计入' : '隐藏后，列表和统计都不再算它') +
        '</span></div>';
  }

  /* ==================== 自定义标记：详情页编辑区 ====================
   * 闭环照抄手机隐藏开关：先 POST 落盘成功 → 再改内存对象做即时反馈 → 失败只提示、不污染内存。
   * 刷新页面后由 applyCustomMarks() 从 data_custom.js 重建，所以这里不用做持久化细节。 */
  function customMarkHtml(game) {
    var m = customMarkOf(game) || {};
    var cur = m.status || '';
    var ro = !!window.GH_STATIC;
    var opts = [{ key: '', label: '未标记', color: '' }].concat(CUSTOM_STATUS);
    // 线上只读版：只留一行状态文字，不渲染任何可点按钮（避免误以为能改）
    if (ro) {
      if (!cur) return '';
      var def = customStatusDef(cur);
      return '<div class="section-title">我的标记（线上只读）</div>' +
        '<div class="cm-box"><div class="cm-status-ro">状态：' +
        esc(def ? def.label : cur) + '</div></div>';
    }
    var seg = opts.map(function (o) {
      return '<button type="button" class="cm-btn' + (cur === o.key ? ' active' : '') +
        '" data-cm-status="' + esc(o.key) + '"' + (o.color ? ' style="--cm-color:' + o.color + '"' : '') +
        '>' + esc(o.label) + '</button>';
    }).join('');
    return '<div class="section-title">我的标记</div>' +
      '<div class="cm-box">' +
        '<div class="cm-seg">' + seg + '</div>' +
        '<div class="cm-tip">标记存本机独立文件，重新拉数据 / 重建页签都不会冲掉。标记「已通关」后，封面和成就条按 Retro 页签的通关样式显示。</div>' +
        '<div class="cm-msg" id="cm-msg"></div>' +
      '</div>';
  }

  /** 点状态按钮：null/空 = 清除该状态；成功后原地改内存 + 重绘 */
  function setCustomMark(game, status, mask) {
    if (window.GH_STATIC) return;
    var key = customWriteKey(game);
    if (!key) { window.alert('这款游戏没有稳定标识，暂时不能打标记'); return; }
    var msg = mask ? mask.querySelector('#cm-msg') : null;
    var btns = mask ? mask.querySelectorAll('.cm-btn') : [];
    [].forEach.call(btns, function (b) { b.disabled = true; });
    if (msg) { msg.className = 'cm-msg'; msg.textContent = '正在保存…'; }
    fetch('/api/custom/mark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: key, patch: { status: status || null } })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
      // 落盘成功才动内存
      if (status) CUSTOM_MARKS[key] = Object.assign({}, CUSTOM_MARKS[key] || {}, { status: status });
      else if (CUSTOM_MARKS[key]) { delete CUSTOM_MARKS[key].status; if (!Object.keys(CUSTOM_MARKS[key]).length) delete CUSTOM_MARKS[key]; }
      applyCustomMarks();
      invalidateAllSources();
      renderLibrary();
      [].forEach.call(btns, function (b) {
        b.disabled = false;
        b.classList.toggle('active', b.getAttribute('data-cm-status') === (status || ''));
      });
      if (msg) { msg.className = 'cm-msg ok'; msg.textContent = status ? '已标记' : '已清除'; }
    }).catch(function (e) {
      [].forEach.call(btns, function (b) { b.disabled = false; });
      if (msg) { msg.className = 'cm-msg err'; msg.textContent = '保存失败：' + e.message; }
      window.alert('保存失败：' + e.message);
    });
  }

  /** 手改分类：存 overrides → 就地更新弹层按钮和分类格 → 重绘背后列表 */
  function setPhoneCategory(game, cat, mask) {
    var p = phoneEntry(game);
    if (!p) return;
    var pkg = (p.extra || {}).pkg || p.externalId;
    fetch('/api/phone/visibility', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pkg: pkg, category: cat })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
      if (!p.extra) p.extra = {};
      p.extra.category = cat;
      p.extra.categoryKey = (cat === '游戏') ? 'game' : (cat === '单机' ? 'solo' : 'app');
      invalidateSource('phone');
      renderLibrary();
      // 弹层不用关：按钮态 + 「类别」一格就地更新
      [].forEach.call(mask.querySelectorAll('.ph-cat-btn'), function (b) {
        b.classList.toggle('active', b.getAttribute('data-ph-cat') === cat);
      });
      [].forEach.call(mask.querySelectorAll('.pcard .k'), function (k) {
        if (k.textContent === '类别' && k.nextElementSibling) k.nextElementSibling.textContent = cat;
      });
    }).catch(function (e) {
      window.alert('保存失败：' + e.message);
    });
  }

  /** 点开关 → 存到 data/phone/overrides.json（本地文件，不联网）→ 重绘当前列表 */
  function togglePhoneVisible(game, mask) {
    var p = phoneEntry(game);
    if (!p) return;
    var pkg = (p.extra || {}).pkg || p.externalId;
    var nextHidden = !(p.extra || {}).hidden;
    var btn = mask ? mask.querySelector('#ph-vis-btn') : null;
    if (btn) { btn.disabled = true; btn.textContent = '正在保存…'; }
    fetch('/api/phone/visibility', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pkg: pkg, visible: !nextHidden })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
      if (!p.extra) p.extra = {};
      p.extra.hidden = nextHidden;
      invalidateSource('phone');       // 数据是原地改的，引用没变 → 手动清缓存
      if (mask && mask.parentNode) mask.parentNode.removeChild(mask);
      renderLibrary();
    }).catch(function (e) {
      if (btn) { btn.disabled = false; btn.textContent = '保存失败，点我重试'; }
      window.alert('保存失败：' + e.message);
    });
  }

  /** 按登记表格式化某个平台特有字段；无值返回 null */
  function formatFieldValue(type, v) {
    if (v === null || v === undefined || v === '') return null;
    if (type === 'minutes') return formatMinutes(v);
    if (type === 'date') return datePart(v);
    if (type === 'bool') return v ? '是' : '否';
    if (type === 'number') return String(v);
    if (Array.isArray(v)) return v.join(' / ');
    return String(v);
  }

  /* ============================ 平台差异化展示（详情页） ==============================
   * 不同平台的详情页注定长得不一样（用户 2026-10-18 确认），所以做成登记表：
   *   hasAchievements —— 该平台有没有成就系统（任天堂 Switch 没有 → 详情页不渲染成就区）
   *   achStyle        —— 成就区样式：'card'(Xbox 官方风大卡片) / 'compact'(紧凑列表) / 'none'
   * 以后接新平台（Switch / PSN / Epic / 模拟器）只在这里加一行，不用改渲染主流程。
   * ============================================================================ */
  var PLATFORM_DETAIL = {
    steam:  { hasAchievements: true,  achStyle: 'compact' },
    xbox:   { hasAchievements: true,  achStyle: 'card' },     // 官方风：大图 + G 分数 + 获得率
    psn:    { hasAchievements: true,  achStyle: 'compact' },  // 奖杯（未来接入）
    epic:   { hasAchievements: false, achStyle: 'none' },     // Epic 成就接口已关闭，平台层面没有成就 → 不渲染成就区
    phone:  { hasAchievements: false, achStyle: 'none' },     // 手机（屏幕账本）只记使用时长，没有成就
    pc:     { hasAchievements: true,  achStyle: 'compact' },  // PC（Playnite 本地库）只有拿到本地成就数据（AchievementWall）才显示成就——gameHasAchievements 里对 pc 有特判
    emulator: { hasAchievements: true,  achStyle: 'compact' },  // 模拟器：RPCS3(PS3) 有奖杯数据（compact 式）；没数据的老游戏走 gameHasAchievements 的特判不渲染
    switch: { hasAchievements: false, achStyle: 'none' },     // 任天堂没有成就系统（旧占位，保留）
    retroachievements: { hasAchievements: true, achStyle: 'compact' }
  };

  /** 任天堂主机（nintendo-switch / nintendo-switch2 / nintendo-3ds / nintendo-ds）
   *  任天堂从没做过成就系统——不是没拉到，是压根没有，所以成就区永远不渲染。
   *  nintendo-ds 是 3DS 实机上的 DS 卡带（2026-10-23，时长为估算值）。 */
  var NINTENDO_PLATFORM_IDS = ['nintendo-switch', 'nintendo-switch2', 'nintendo-3ds', 'nintendo-ds'];
  function isNintendoPlatform(id) { return NINTENDO_PLATFORM_IDS.indexOf(id) >= 0; }

  /**
   * 任天堂列表的「首次游玩年份」（用户 2026-10-27 定，年份筛选用）。
   * 主机子页签里优先取那台主机自己的 firstPlayedAt（一台游戏多机有的，各机各算）；
   * 「全部主机」页签或条目没写时退游戏级 firstPlayedAt。没有首次游玩时间返回 ''（只落「全部」）。
   */
  function ninFirstYear(g) {
    var t = null;
    if (currentPlatform !== 'nintendo') {
      var arr = (g && g.platforms) || [];
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].platform === currentPlatform) { t = arr[i].firstPlayedAt || null; break; }
      }
    }
    if (!t) t = (g && g.firstPlayedAt) || null;
    if (!t) return '';
    var d = new Date(t);
    return isNaN(d.getTime()) ? '' : String(d.getFullYear());
  }

  function platformDetail(platform) {
    if (isNintendoPlatform(platform)) return { hasAchievements: false, achStyle: 'none' };
    if (platform === 'emu-ps3') return { hasAchievements: true, achStyle: 'ps3' };   // PS3 奖杯 = 索尼专有样式（用户 2026-10-25 定）
    if (isEmuPlatform(platform)) return PLATFORM_DETAIL.emulator;   // emu-* 主机共用模拟器一张表
    return PLATFORM_DETAIL[platform] || { hasAchievements: true, achStyle: 'compact' };
  }

  /** 取某平台的「特有字段」登记表；
   *  RA 拆出来的 ra-* 主机共用 retroachievements 一张表，
   *  任天堂三台主机共用 nintendo 一张表，
   *  模拟器拆出来的 emu-* 主机共用 emulator 一张表。 */
  function platformFieldDefs(pid) {
    var F = window.PLATFORM_FIELDS || {};
    if (F[pid]) return F[pid];
    if (isRaPlatform(pid)) return F.retroachievements || [];
    if (isNintendoPlatform(pid)) return F.nintendo || [];
    if (isEmuPlatform(pid)) return F.emulator || [];
    if (pid.indexOf('phone:') === 0) return F.phone || [];
    return [];
  }

  /** 这款游戏的详情页要不要显示成就区（任一所属平台有成就系统就算有） */
  function gameHasAchievements(game) {
    return (game.platforms || []).some(function (p) {
      // PC / 模拟器特判：只有真拿到本地成就/奖杯数据才显示成就区，没数据的照旧不渲染
      if (p.platform === 'pc' || isEmuPlatform(p.platform)) return (p.achievements.items || []).length > 0;
      return platformDetail(p.platform).hasAchievements;
    });
  }

  /** 游玩天数：优先用按天记录的实际条数（source 顶层字段，旧数据再兜底 extra） */
  function gamePlayDays(game) {
    var n = 0;
    (game.platforms || []).forEach(function (p) {
      var ex = p.extra || {};
      var d = Number(p.calendarDays || 0) || Number(p.totalPlayedDays || 0)
        || Number(ex.calendarDays || 0) || Number(ex.totalPlayedDays || 0);
      if (d > n) n = d;
    });
    return n;
  }

  /** 这款游戏里，所有「有成就系统且有明细」的平台（跨端游戏可能同时有 Steam + Xbox 成就） */
  function achievementPlatforms(game) {
    return (game.platforms || []).filter(function (p) {
      return platformDetail(p.platform).hasAchievements && (p.achievements.items || []).length > 0;
    });
  }

  /** 紧凑列表式成就条目（Steam / PSN / 模拟器 等，图标小、一行一条） */
  function compactAchHtml(it) {
    // unlockedAt 为空但 unlocked=true（本地成就墙只有计数没时间）也算已解锁
    var on = !!it.unlockedAt || it.unlocked === true;
    // 远程图标：本地版先不加载（走后端按需下载→本地）；线上版直接显示（CDN 地址可靠）
    var badgeInner = !it.iconUrl ? '★'
      : (/^https?:/.test(it.iconUrl)
          ? (window.GH_STATIC
              ? '<img src="' + esc(it.iconUrl) + '" alt="" loading="lazy" onerror="this.remove()">'
              : '<img class="pending" data-ach="' + esc(it.id) + '" data-remote="' + esc(it.iconUrl) + '">')
          : '<img src="' + esc(it.iconUrl) + '" alt="" onerror="this.remove()">');
    // RA 成就带点数（0 点的是「进度型」成就），有的平台没有这项，就自动不显示
    var pts = (it.points !== null && it.points !== undefined && it.points !== '') ? (' · ' + it.points + ' 点') : '';
    var extra = pts + (on ? (it.unlockedAt ? ' · 解锁于 ' + datePart(it.unlockedAt) : ' · 已解锁（时间未记录）') : ' · 未解锁');
    return '<div class="ach-item ' + (on ? 'on' : 'off') + '">' +
      '<div class="badge">' + badgeInner + (on ? '<i class="tick">✓</i>' : '') + '</div>' +
      '<div><div class="a-name">' + esc(it.name) + '</div>' +
      '<div class="a-desc">' + esc(it.description || '') + extra + '</div></div>' +
    '</div>';
  }

  /**
   * Xbox 官方风成就卡片：左边大图（约占一半），右边文字 + G 分数 + 获得率 + 进度条。
   * 参照 Xbox 官方成就页的排版（用户 2026-10-18 提出参照官方放大）。
   */
  function xboxAchCardHtml(it) {
    var on = !!it.unlockedAt;
    var img = !it.iconUrl ? '<span class="xach-noimg">★</span>'
      : (/^https?:/.test(it.iconUrl)
          ? (window.GH_STATIC
              ? '<img src="' + esc(it.iconUrl) + '" alt="" loading="lazy" onerror="this.remove()">'
              : '<img class="pending" data-ach="' + esc(it.id) + '" data-remote="' + esc(it.iconUrl) + '" alt="">')
          : '<img src="' + esc(it.iconUrl) + '" alt="" onerror="this.remove()">');
    var rarityTxt = (it.rarity != null) ? (' · ' + it.rarity + '% 的玩家已获得') : '';
    return '<div class="xach-card ' + (on ? 'on' : 'off') + '">' +
      '<div class="xach-img">' + img +
        (on ? '<i class="xach-tick">✓</i>' : '<i class="xach-lock">🔒</i>') + '</div>' +
      '<div class="xach-info">' +
        '<div class="xach-top"><span class="xach-name">' + esc(it.name) + '</span>' +
          (it.gamerscore ? '<span class="xach-g">' + esc(it.gamerscore) + '</span>' : '') + '</div>' +
        '<div class="xach-desc">' + esc(it.description || '') + '</div>' +
        '<div class="xach-bar"><i style="width:' + (on ? 100 : 0) + '%"></i></div>' +
        '<div class="xach-meta">' + (on ? ('已解锁 ' + datePart(it.unlockedAt)) : '已解锁 0%') + rarityTxt + '</div>' +
      '</div>' +
    '</div>';
  }

  /** PS3 奖杯列表（索尼专有样式，仿主机内 XMB 奖杯界面，2026-10-25）：
   *  全量列出（含锁定的），锁定的灰图；隐藏奖杯数据层已打码「隐藏奖杯」；
   *  头部一行奖杯进度 + 铜银金白金分类统计。 */
  function ps3TrophyListHtml(p) {
    var items = p.achievements.items || [];
    var gradeName = { P: '白金', G: '金', S: '银', B: '铜' };
    var counts = { P: 0, G: 0, S: 0, B: 0 };
    items.forEach(function (it) { if (counts[it.type] !== undefined) counts[it.type]++; });
    var pct = p.achievements.total ? Math.round((p.achievements.unlocked / p.achievements.total) * 100) : 0;
    var head = '<div class="psn-head"><span>奖杯进度 ' + pct + '%（' + p.achievements.unlocked + '/' + p.achievements.total + '）</span>' +
      '<span class="psn-counts">铜 ' + counts.B + ' · 银 ' + counts.S + ' · 金 ' + counts.G + ' · 白金 ' + counts.P + '</span></div>';
    var rows = items.map(function (it) {
      var on = !!it.unlockedAt;
      var g = gradeName[it.type] || '';
      return '<div class="psn-row ' + (on ? 'on' : 'off') + '">' +
        '<div class="psn-img">' + (it.iconUrl
            ? '<img src="' + esc(it.iconUrl) + '" alt="" loading="lazy" onerror="this.remove()">'
            : '★') +
          (on ? '<i class="psn-tick">✓</i>' : '') + '</div>' +
        '<div class="psn-info">' +
          '<div class="psn-top"><span class="psn-name">' + (on ? '' : '锁定的奖杯：') + esc(it.name) + '</span>' +
            (g ? '<span class="psn-grade g-' + esc(it.type) + '">' + g + '杯</span>' : '') + '</div>' +
          '<div class="psn-desc">' + esc(it.description || '') + '</div>' +
          '<div class="psn-meta">' + (on ? ('解锁于 ' + datePart(it.unlockedAt)) : '未解锁') + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
    return '<div class="psn-trophy-list">' + head + rows + '</div>';
  }

  function openDetail(game) {
    var a = aggGame(game);

    var pcards = game.platforms.map(function (p) {
      var pl = getPlatform(p.platform);
      var pct = achPct(p.achievements.unlocked, p.achievements.total, p);
      var cell = function (k, v) {
        return '<div><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div></div>';
      };
      // 通用字段：没值的就不显示（例如 Steam 没有「首次游玩」）
      var cells = '';
      cells += cell('时长', formatMinutes(p.totalMinutes));
      if (p.lastPlayedAt) cells += cell('最后游玩', datePart(p.lastPlayedAt));
      if (p.firstPlayedAt) cells += cell('首次游玩', datePart(p.firstPlayedAt));
      // 成就一行：该平台没有成就系统（如 Switch）就不显示；PC / 模拟器只有真有成就数据才显示
      var achData = (p.achievements.items || []).length > 0;
      var achCellOk = platformDetail(p.platform).hasAchievements &&
        ((p.platform === 'pc' || isEmuPlatform(p.platform)) ? achData : true);
      if (achCellOk) {
        cells += cell('成就', achCountText(p.achievements.unlocked, p.achievements.total));
      }
      if (p.launchSessions && p.launchSessions.length) cells += cell('启动次数', p.launchSessions.length);
      if (p.timeRecords && p.timeRecords.length) cells += cell('时间记录', p.timeRecords.length);
      // 平台特有字段：来自 platform_fields.js 登记表
      // RA 按主机拆成 ra-nes / ra-gba … 多个平台，它们共用 retroachievements 那张字段表
      var defs = platformFieldDefs(p.platform);
      var extraCells = defs.map(function (d) {
        var v = formatFieldValue(d.type, (p.extra || {})[d.key]);
        return v === null ? '' : cell(d.label, esc(v));
      }).join('');
      return '<div class="pcard" style="border-left-color:' + pl.color + '">' +
        '<div class="pcard-head">' +
          '<span class="p-tag" style="background:' + pl.color + '">' + esc(pl.name) + '</span>' +
          // 平台原始名只在「有区分价值」时显示：不是十六进制代号、也不与标题重复
          (!/^[0-9a-f]{32}$/i.test(String(p.title || '')) && p.title !== game.title
            ? '<span class="pcard-title">' + esc(p.title) + '</span>'
            : '') +
        '</div>' +
        '<div class="pcard-grid">' + cells + extraCells + '</div>' +
        (defs.length ? '<div class="pcard-note">以上为该平台特有字段（' + esc(pl.name) + '）</div>' : '') +
        // 没有成就系统的平台（任天堂全平台）不画那条进度条，免得看着像「0% 未解锁」
        (platformDetail(p.platform).hasAchievements
          ? '<div class="ach-bar" style="margin-top:9px"><i style="width:' + pct + '%"></i></div>'
          : '') +
      '</div>';
    }).join('');

    var achHtml = a.items.map(compactAchHtml).join('')
      || '<div class="a-desc" style="color:var(--text-2)">暂无成就数据</div>';

    // 成就区：按平台登记表决定「显示不显示」+「每个平台各用什么样式」。
    // 任天堂 Switch 这类没有成就系统的平台 → 整块不渲染（用户 2026-10-18 要求提前分开设计）。
    // 跨端游戏（如同时在 Steam 和 Xbox 有记录）→ 各平台各渲染一段，互不吞掉。
    var showAch = gameHasAchievements(game);
    var achBlockHtml = '';
    if (showAch) {
      var achPlats = achievementPlatforms(game);
      var multi = achPlats.length > 1;   // 多于一个平台有成就时才加小标题
      // RA 的成就明细是「打开详情才按需拉」的（省请求）；没拉到时给一句人话提示，别让人以为坏了
      // total > 0 说明有成就组要拉明细；total 为 0 但时长也空 → 也要拉（这类游戏没有成就组，
      // 但 RA 仍记了游玩时长，不拉就永远显示「—」）。已经拉到明细的一律不再请求。
      var raPending = achPlats.some(function (p) {
        return String(p.platform).indexOf('ra-') === 0
          && !(p.achievements.items || []).length
          && (p.achievements.total > 0 || !p.totalMinutes);
      });
      achBlockHtml = achPlats.map(function (p) {
        var st = platformDetail(p.platform).achStyle;
        var body = (st === 'card')
          // Xbox 官方风大卡片：大图占一半、文字占一半，带 G 分数 / 获得率 / 进度条
          ? '<div class="xach-grid">' + p.achievements.items.map(xboxAchCardHtml).join('') + '</div>'
          // PS3 奖杯：索尼主机原版样式（全量列出，锁定的灰图，隐藏奖杯打码）
          : (st === 'ps3')
          ? ps3TrophyListHtml(p)
          : '<div class="ach-list">' + p.achievements.items.map(compactAchHtml).join('') + '</div>';
        return (multi ? '<div class="ach-sub">' + esc(getPlatform(p.platform).name) + ' 成就</div>' : '') + body;
      }).join('');
      if (!achBlockHtml) achBlockHtml = '<div class="ach-list">' + achHtml + '</div>';   // 明细还没拉到时用聚合列表兜底
      if (raPending) {
        achBlockHtml = '<div class="a-desc" style="color:var(--text-2);margin-bottom:8px">'
          + '正在从 RetroAchievements 补全成就明细和游玩时长（只这一次，之后存本地）…</div>' + achBlockHtml;
      }
    }

    var metaHtml =
      metaCell('总时长', formatMinutes(a.total)) +
      metaCell('首次游玩', a.first ? datePart(a.first) : '—') +
      metaCell('最后游玩', a.last ? datePart(a.last) : '—') +
      metaCell('数据来源', gameSourceLabel(game) || '—') +
      (game.developer ? metaCell('开发商', esc(game.developer)) : '') +
      (game.publisher && game.publisher !== game.developer ? metaCell('发行商', esc(game.publisher)) : '') +
      (game.releaseDate ? metaCell('发行日期', esc(game.releaseDate)) : '') +
      (showAch ? metaCell('成就', achCountText(a.achUnlocked, a.achTotal)) : '') +
      metaCell('类型', (game.genres && game.genres.length) ? game.genres.join(' / ') : '—');

    // 别名行：滤掉无意义的十六进制代号（Epic 的 appName）和与标题重复的，别让人看乱码
    var aliases = ((game.aliases || []).filter(function (x) {
      return x && !/^[0-9a-f]{32}$/i.test(x) && x !== game.title;
    })).join(' · ');

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML =
      '<div class="modal" role="dialog">' +
        '<div class="modal-head">' +
          coverHtml(game, true) +
          '<div><h2>' + esc(game.title) + '</h2><div class="aliases">' + esc(aliases) + '</div></div>' +
          '<button class="modal-close" aria-label="关闭">×</button>' +
        '</div>' +
        '<div class="section-title">基本信息</div>' +
        '<div class="meta-grid">' + metaHtml + '</div>' +
        (function () {
          // 简介优先长文 description，enrich/各平台补的通常是 shortDescription（PC/模拟器详情页 2026-10-22 修复）
          // 任天堂不显示（2026-10-27 用户定：资料库补的繁体长文太占版面；数据里仍保留）
          var isNin = ((game.platforms || [])).some(function (p) { return (p.platform || '').indexOf('nintendo') === 0; });
          if (isNin) return '';
          var desc = game.description || game.shortDescription;
          return desc ? '<div class="a-desc" style="margin:10px 2px 0">' + esc(desc) + '</div>' : '';
        })() +
        phoneToggleHtml(game) +
        customMarkHtml(game) +
        // 2026-12-24：DS 存档实拍已迁移到 user_screenshot（详情页截图区），这里不再读 extra.proofImages
        '<div class="section-title">' + esc(gameSourceLabel(game) || '平台') + ' 原始数据（按该平台自己的字段展示）</div>' +
        pcards +
        // 游玩日历排在成就列表之前（2026-11-13 用户定）：PC 成就动辄几十个格子，
        // 日历放在后面会被撑到页面底部看不见。任天堂/手机本来就没有成就列表，
        // 对调顺序后它们的位置不变（成就块是空串）。
        gameCalendarSection(game) +
        (showAch ? '<div class="section-title">成就列表（' + achCountText(a.achUnlocked, a.achTotal) + '）</div>' + achBlockHtml : '') +
      '</div>';

    function close() {
      if (mask.parentNode) { mask.parentNode.removeChild(mask); }
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }

    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    mask.querySelector('.modal-close').addEventListener('click', close);
    var phBtn = mask.querySelector('#ph-vis-btn');
    if (phBtn) phBtn.addEventListener('click', function () { togglePhoneVisible(game, mask); });
    [].forEach.call(mask.querySelectorAll('.ph-cat-btn'), function (b) {
      b.addEventListener('click', function () { setPhoneCategory(game, b.getAttribute('data-ph-cat'), mask); });
    });
    [].forEach.call(mask.querySelectorAll('.cm-btn'), function (b) {
      b.addEventListener('click', function () { setCustomMark(game, b.getAttribute('data-cm-status'), mask); });
    });
    document.addEventListener('keydown', onKey);
    window.__closeModal = close;
    document.body.appendChild(mask);
    localizeIcons(mask, game);
    lazyLoadRaDetail(mask, game);
    bindAchLightbox(mask);
  }

  /**
   * 成就大图浮层：点击成就徽章，把同一张图（微软官方 CDN 原图，分辨率很高）
   * 放大显示在当前页面中央；点 ×、点空白处或按 Esc 关闭。
   */
  function openLightbox(src, title) {
    var lb = document.createElement('div');
    lb.className = 'lightbox';
    lb.innerHTML =
      '<div class="lightbox-body">' +
        '<button class="modal-close" aria-label="关闭">×</button>' +
        '<img src="' + esc(src) + '" alt="">' +
        (title ? '<div class="lightbox-title">' + esc(title) + '</div>' : '') +
      '</div>';
    function close() {
      if (lb.parentNode) { lb.parentNode.removeChild(lb); }
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    lb.addEventListener('click', function (e) { if (e.target === lb) close(); });
    lb.querySelector('.modal-close').addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(lb);
  }

  /** 给详情弹层里每个成就图绑「点击看大图」（图标可能在本地化后才有 src，点击时才取）。
   * 两种形态都支持：Steam 的 .badge 和 Xbox 大卡片的 .xach-img。 */
  function bindAchLightbox(mask) {
    [].forEach.call(mask.querySelectorAll('.ach-item .badge, .xach-card .xach-img'), function (badge) {
      badge.classList.add('zoomable');
      badge.addEventListener('click', function () {
        var img = badge.querySelector('img');
        if (!img) return;                     // 没图的成就（只有 ★ 占位）不弹
        var card = badge.closest('.ach-item, .xach-card');
        var name = card && (card.querySelector('.a-name') || card.querySelector('.xach-name'));
        openLightbox(img.src, name ? name.textContent : '');
      });
    });
  }

  /**
   * RetroAchievements 按需补全：打开某款 RA 游戏详情时才发那 1 个请求。
   * 一次拿回：成就明细（含图标）+ 游玩时长 + 发售日 / 开发商 / 发行商 / 类型。
   * 结果存在本地，所以每款游戏一生只打扰 RA 一次（配合导入页的「补全全部」可以先跑完）。
   */
  function lazyLoadRaDetail(mask, game) {
    var p = null;
    game.platforms.forEach(function (x) {
      if (String(x.platform).indexOf('ra-') === 0 && x.externalId && !x.__raLoaded) p = x;
    });
    if (!p) return;
    p.achievements = p.achievements || { total: 0, unlocked: 0, items: [] };
    // 明细和时长都已经有了 → 不用再拉
    if ((p.achievements.items || []).length && p.totalMinutes) return;
    p.__raLoaded = true;                 // 标记，避免重复请求 / 循环重渲染
    fetch('/api/ra/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: p.externalId }),
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok || !d.game) return;
        var info = d.game;
        if (info.items && info.items.length) {
          p.achievements.items = info.items;
          p.achievements.total = info.items.length;
          p.achievements.unlocked = info.items.filter(function (i) { return !!i.unlockedAt; }).length;
        }
        if (d.playtimeMinutes) p.totalMinutes = d.playtimeMinutes;
        if (info.releaseDate) game.releaseDate = info.releaseDate;
        if (info.developer) game.developer = info.developer;
        if (info.publisher) game.publisher = info.publisher;
        if (info.genre) {
          game.genres = String(info.genre).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        }
        if (p.extra && info.completion != null) p.extra.percent = Math.round(Number(info.completion));
        if (window.__closeModal) window.__closeModal();
        openDetail(game);                // 重新渲染（此时 __raLoaded 已为 true，不会再触发）
      })
      .catch(function () { /* 静默失败：详情页仍显示原有的数量与时长 */ });
  }

  /**
   * 成就图标「按需本地化」：打开详情时才向后端要这一款游戏的图标（下载一次，之后全走本地）。
   * 非 Steam 平台或请求失败时，退回直接加载远程地址（加载失败由 onerror 移除，露出色块）。
   */
  function localizeIcons(mask, game) {
    if (window.GH_STATIC) return;   // 线上只读版：图标已由补齐任务本地化，不再请求服务端
    var imgs = mask.querySelectorAll('img.pending');
    if (!imgs.length) return;
    var fallback = function () {
      [].forEach.call(imgs, function (im) {
        im.className = '';
        im.src = im.getAttribute('data-remote');
        im.onerror = function () { im.remove(); };
      });
    };
    var steam = null, xbox = null;
    game.platforms.forEach(function (p) {
      if (p.platform === 'steam' && p.externalId) steam = p;
      if (p.platform === 'xbox' && p.externalId) xbox = p;
    });

    /** 把「成就名/成就id -> 本地路径」的映射应用到图片上，并同步回内存数据 */
    function applyMap(map, play) {
      [].forEach.call(imgs, function (im) {
        var key = im.getAttribute('data-ach');
        var local = map[key] || map[String(key)];
        if (local && play) {
          (play.achievements.items || []).forEach(function (it) {
            if (String(it.id) === String(key)) it.iconUrl = local;   // 下次打开直接命中本地文件
          });
        }
        im.className = '';
        im.src = local || im.getAttribute('data-remote');
        im.onerror = function () { im.remove(); };
      });
    }

    if (steam) {
      fetch('/api/steam/icons?appid=' + encodeURIComponent(steam.externalId))
        .then(function (r) { return r.json(); })
        .then(function (d) { applyMap((d && d.ok && d.icons) || {}, steam); })
        .catch(fallback);
      return;
    }
    if (xbox) {
      // Xbox 也一样：图标下载到 assets/xbox/<titleId>/icons/，封面到 assets/covers/xbox/
      fetch('/api/xbox/icons?titleId=' + encodeURIComponent(xbox.externalId))
        .then(function (r) { return r.json(); })
        .then(function (d) {
          applyMap((d && d.ok && d.icons) || {}, xbox);
          if (d && d.ok && d.cover) { game.cover = d.cover; }   // 封面也换成本地文件
        })
        .catch(fallback);
      return;
    }
    fallback();
  }

  /* ============================ 生涯页面 ============================ */

  /* ============================ 跨平台统一时间轴 ==============================
   * 2026-11-18 全量改为直读标准数据 window.GAME_DATA_STANDARD
   * （用户硬约定：页面数据一律以标准数据为起点）。按天视图已删，只留「按月 / 首次游玩」，
   * 两视图都用封面网格，共用 stdEligibleGames() 有效口径（隐藏 / 应用 / 非单机手机不计入）。
   *
   * 归月 + 角标时长：
   *   - 有 source.daily 的平台（Nintendo / PC 等）：按 daily 日期归月，角标 = 该游戏在这个月的分钟和。
   *   - 没有 daily 的平台：只有 lastPlayedAt 一个时间点，按最后游玩月份兜底，角标 = 总时长。
   * ================================================================ */

  var tlMode = 'month';         // 'month' | 'first'
  var careerTlMonths = 6;       // 按月视图已展开多少个月
  var careerFirstYears = 1;     // 首次游玩视图：一次加载一年
  var careerTlFilter = 'all';   // 平台筛选：all / steam / xbox / nintendo / retro…
  var careerTlCleared = false;  // 通关筛选：false=全部 | true=只看已通关（工具栏按钮 toggle）

  /** 标准数据通关判定（时间轴专用）：顶层 clearStatus + 手标即时生效。
   *  手标 status=finished 只写 CUSTOM_MARKS，标准数据的 clearStatus 要等下次同步才重算，
   *  所以这里同时读标记表，保证刚标完立刻能筛出来（口径同列表页 isClearedGame）。 */
  function stdIsCleared(g, s) {
    var cs = g && g.clearStatus;
    if (cs === 'finished' || cs === 'mastered' || cs === 'beaten') return true;
    var m = (CUSTOM_MARKS || {})[(s.platform || '') + ':' + (s.externalId || '')];
    return !!(m && m.status === 'finished');
  }

  function tlMatchFilter(p) {
    if (careerTlFilter === 'all') return true;
    var pid = p.platform;
    if (careerTlFilter === 'nintendo') return isNintendoPlatform(pid);
    if (careerTlFilter === 'retro') return isRaPlatform(pid);
    if (careerTlFilter === 'emu') return isEmuPlatform(pid);
    return pid === careerTlFilter;
  }

  /**
   * 按月聚合（标准数据）：
   *   - source.daily 有日历：把每天分钟归到对应 YYYY-MM，角标 = 该游戏这个月的分钟和
   *     （一款游戏跨月会出现多次，但每月数字不同，真正反映"这个月玩了多久"）。
   *   - 没有 daily：用 lastPlayedAt 兜底到最后游玩那一个月，角标 = 总时长（只出现一次，不会重复）。
   * 不需要 exact/fallback 标注或排序特判——每款每行都是一个有意义的时长。
   * 返回 [{ month:'2026-10', rows:[{g,s,minutes}] }]，月份倒序，月内按时长降序。
   */
  function monthGroups() {
    var months = {};
    stdEligibleGames().forEach(function (row) {
      var g = row.g, s = row.s;
      if (!tlMatchFilter(s)) return;
      if (careerTlCleared && !stdIsCleared(g, s)) return;   // 只看通关
      var key = s.platform + '|' + String(s.externalId || '');
      var daily = s.daily || {};
      var days = Object.keys(daily);
      if (days.length) {
        days.forEach(function (day) {
          var d = String(day).slice(0, 10);          // daily 的 key 本来就是北京自然日 YYYY-MM-DD
          if (!d) return;
          var m = d.slice(0, 7);
          var agg = months[m] = months[m] || {};
          var it = agg[key];
          if (!it) it = agg[key] = { g: g, s: s, minutes: 0 };
          it.minutes += Number(daily[day]) || 0;
        });
      } else {
        var last = stdBjDate(g.lastPlayedAt || s.lastPlayedAt);
        if (!last) return;
        var m2 = last.slice(0, 7);
        var agg2 = months[m2] = months[m2] || {};
        if (!agg2[key]) agg2[key] = { g: g, s: s, minutes: Number(s.totalMinutes) || 0 };
      }
    });
    return Object.keys(months).sort().reverse().map(function (m) {
      var list = Object.keys(months[m]).map(function (k) { return months[m][k]; });
      list.sort(function (a, b) { return (b.minutes || 0) - (a.minutes || 0); });
      return { month: m, rows: list };
    });
  }

  /** 月视图：某个月玩了哪些游戏（封面网格，和首次游玩同款），角标 = 该游戏这个月游玩时长 */
  function timelineMonthHtml() {
    var groups = monthGroups();
    if (!groups.length) return '<div class="a-desc">这个筛选下没有记录。</div>';
    var shown = groups.slice(0, careerTlMonths);

    var body = shown.map(function (mo) {
      var y = mo.month.slice(0, 4), mth = Number(mo.month.slice(5, 7));
      var head = '<div class="tl-date">' +
        '<span class="tl-d">' + y + ' 年 ' + mth + ' 月</span>' +
        '<span class="tl-sum">' + mo.rows.length + ' 款</span>' +
        '</div>';
      var cards = mo.rows.map(function (r) { return fcCardHtml(r, formatMinutes(r.minutes)); }).join('');
      return '<div class="tl-day">' + head + '<div class="fc-grid">' + cards + '</div></div>';
    }).join('');

    var more = (groups.length > shown.length)
      ? '<button class="src-btn tl-more" id="tl-more">再往前 6 个月（还有 ' + (groups.length - shown.length) + ' 个月）</button>'
      : '<div class="day-hint">已经到底了 —— 最早 ' + groups[groups.length - 1].month + '</div>';

    return '<div class="tl-note">这个月玩了哪些游戏，数据来自<b>标准数据</b>。' +
        '有日历的游戏角标是它<b>这个月的游玩时长</b>（跨月游戏各月不同）；' +
        '没有日历的平台只在最后一次游玩那个月出现一次、角标用总时长。隐藏 / 应用 / 非单机手机不计入。</div>' +
      body + more;
  }

  /**
   * 首次游玩视图：按第一次玩这款游戏的年月分组，每月一张封面网格。
   * 标准数据里 firstPlayedAt 目前只有部分平台提供，没有的就诚实不列，禁止拿成就时间去凑。
   * 返回 [{ month:'2026-10', rows:[{g,s,minutes,first}] }]，月份倒序，月内按首次时间倒序。
   */
  function firstPlayGroups() {
    var months = {};
    stdEligibleGames().forEach(function (row) {
      var g = row.g, s = row.s;
      var iso = g.firstPlayedAt || s.firstPlayedAt;
      if (!iso) return;
      if (!tlMatchFilter(s)) return;
      if (careerTlCleared && !stdIsCleared(g, s)) return;   // 只看通关
      var date = stdBjDate(iso);
      if (!date) return;
      var m = date.slice(0, 7);
      (months[m] = months[m] || []).push({
        g: g, s: s,
        minutes: Number(s.totalMinutes) || 0,
        first: date
      });
    });
    return Object.keys(months).sort().reverse().map(function (m) {
      var list = months[m];
      list.sort(function (a, b) { return a.first < b.first ? 1 : -1; });
      return { month: m, rows: list };
    });
  }

  /**
   * 一张封面卡（按月 / 首次游玩共用）。
   * 角标：按月视图传 badge=当月时长（无精确值传 —）；首次游玩不传，用首次游玩日期。
   */
  function fcCardHtml(r, badge, tip) {
    var txt = (badge === undefined || badge === null)
      ? (String(r.first || '').length >= 10
          ? (Number(r.first.slice(5, 7)) + '月' + Number(r.first.slice(8, 10)) + '日')
          : '')
      : badge;
    var sid = String((r.s || {}).externalId || '');
    return '<div class="fc-card" data-ns-game="' + esc(sid) + '">' +
      '<div class="fc-imgwrap">' +
        '<img class="fc-img" src="' + esc(r.g.cover || '') + '" alt="" loading="lazy">' +
        '<span class="fc-min"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + esc(txt) + '</span>' +
      '</div>' +
      '<span class="fc-name" title="' + esc(r.g.title) + '">' + esc(r.g.title) + '</span>' +
    '</div>';
  }

  /** 首次游玩视图：按自然年加载，一次一年，年内按月分开。 */
  function timelineFirstHtml() {
    var groups = firstPlayGroups();
    if (!groups.length) return '<div class="a-desc">这个筛选下没有首次游玩记录。</div>';

    // 月 → 年
    var byYear = {};
    groups.forEach(function (mo) {
      var y = mo.month.slice(0, 4);
      (byYear[y] = byYear[y] || []).push(mo);
    });
    var allYears = Object.keys(byYear).sort().reverse();
    var years = allYears.slice(0, careerFirstYears);
    var total = groups.reduce(function (s, g) { return s + g.rows.length; }, 0);

    var body = years.map(function (y) {
      var mos = byYear[y];
      var yCount = mos.reduce(function (s, m) { return s + m.rows.length; }, 0);
      var yMin = mos.reduce(function (s, m) {
        return s + m.rows.reduce(function (t, r) { return t + r.minutes; }, 0);
      }, 0);
      var head = '<div class="tl-year"><span class="tl-y">' + y + ' 年</span>' +
        '<span class="tl-sum">新玩 ' + yCount + ' 款 · 累计 ' + formatMinutes(yMin) + '</span></div>';
      var blocks = mos.map(function (mo) {
        var mth = Number(mo.month.slice(5, 7));
        return '<div class="tl-day">' +
          '<div class="tl-date"><span class="tl-d">' + mth + ' 月</span>' +
            '<span class="tl-sum">第一次玩了 ' + mo.rows.length + ' 款</span></div>' +
          '<div class="fc-grid">' + mo.rows.map(function (r) { return fcCardHtml(r); }).join('') + '</div>' +
        '</div>';
      }).join('');
      return '<div class="tl-yearblock">' + head + blocks + '</div>';
    }).join('');

    var left = allYears.length - years.length;
    var more = left > 0
      ? '<button class="src-btn tl-more" id="tl-more">再往前一年（还有 ' + left + ' 年，共 ' + total + ' 款）</button>'
      : '<div class="day-hint">已经到底了 —— 最早 ' + allYears[allYears.length - 1] + ' 年</div>';

    return '<div class="tl-note">按<b>第一次玩这款游戏</b>的时间排（小黑盒同款），<b>一次加载一年</b>，年内再按月分开。' +
        '数据来自<b>标准数据</b>，按北京时间取自然日；目前只有部分平台提供首次游玩时间，没有的游戏不会硬凑。' +
        '卡片右下角是<b>首次游玩日期</b>，隐藏 / 应用 / 非单机手机不计入。</div>' +
      body + more;
  }

  function timelineHtml() {
    if (tlMode === 'first') return timelineFirstHtml();
    return timelineMonthHtml();
  }

  /* ============ 最近在玩 ============
   * 和「游玩时间轴」互补：时间轴按天看；最近在玩按游戏看。
   * 2026-11-18 改为直接读标准数据：只看最后一次游玩时间（lastPlayedAt，北京时间自然日）
   * 落在最近 rpDays 天内的游戏，按时间倒序。不再掺任天堂按天历史 / Steam 近两周等老数据特例。
   * 有效游戏口径见 stdEligibleGames()：隐藏、应用、非单机手机不计入。
   */

  // 只看最近 7 天，更早的去「游玩时间轴 / 时长排行」看
  var rpDays = 7;
  var rpFilter = 'all';     // 平台筛选

  function rpMatchFilter(p) {
    if (rpFilter === 'all') return true;
    if (rpFilter === 'nintendo') return isNintendoPlatform(p.platform);
    if (rpFilter === 'retro') return isRaPlatform(p.platform);
    if (rpFilter === 'emu') return isEmuPlatform(p.platform);
    return p.platform === rpFilter;
  }

  /** 标准数据的平台展示名 / 配色（同 standard_view.js 的 subLabel + PLAT_COLOR） */
  function stdPlatMeta(platform) {
    var SUB = {'nintendo-switch':'Switch','nintendo-switch2':'Switch2','nintendo-3ds':'3DS',
      'nintendo-ds':'DS','ra-gba':'GBA','ra-nes':'NES','ra-snes':'SNES','ra-arc':'ARC','ra-ds':'DS',
      'ra-md':'MD','ra-psp':'PSP','ra-ps2':'PS2','ra-wii':'Wii','ra-gc':'GC','ra-ngp':'NGP','ra-sms':'SMS',
      'emu-ps3':'PS3','emu-wii':'Wii','emu-arc':'ARC'};
    var COLOR = {'nintendo-switch':'#e60012','nintendo-switch2':'#00a8e8','nintendo-3ds':'#8e8e93',
      'nintendo-ds':'#7c5cbf','xbox':'#107c10','steam':'#1b9bf0','epic':'#333e48',
      'pc':'hsl(331,52%,42%)','phone':'#2f7cf6','emu-wii':'hsl(71,52%,42%)',
      'emu-arc':'hsl(82,52%,42%)','emu-ps3':'hsl(80,52%,42%)','ra-arc':'hsl(116,52%,42%)',
      'ra-ds':'hsl(141,52%,42%)','ra-gba':'hsl(344,52%,42%)','ra-gc':'hsl(218,52%,42%)',
      'ra-md':'hsl(45,52%,42%)','ra-nes':'hsl(342,52%,42%)','ra-ngp':'hsl(41,52%,42%)',
      'ra-ps2':'hsl(113,52%,42%)','ra-psp':'hsl(175,52%,42%)','ra-sms':'hsl(355,52%,42%)',
      'ra-snes':'hsl(127,52%,42%)','ra-wii':'hsl(105,52%,42%)'};
    return { name: SUB[platform] || platform, color: COLOR[platform] || '#7f8c8d' };
  }

  /** 相对时间：今天 / 昨天 / N 天前 / N 周前 / N 个月前 */
  function agoText(dateKey) {
    var base = new Date(); base.setHours(0, 0, 0, 0);
    var d = new Date(dateKey + 'T00:00:00');
    var diff = Math.round((base.getTime() - d.getTime()) / 86400000);
    if (diff <= 0) return '今天';
    if (diff === 1) return '昨天';
    if (diff < 7) return diff + ' 天前';
    if (diff < 30) return Math.floor(diff / 7) + ' 周前';
    if (diff < 365) return Math.floor(diff / 30) + ' 个月前';
    return Math.floor(diff / 365) + ' 年前';
  }

  /**
   * 最近在玩：读标准数据，按最后一次游玩时间（lastPlayedAt）取最近 rpDays 天。
   * 一条记录 = 一款标准游戏（当前每款一条 source）；有效游戏口径见 stdEligibleGames()。
   * 时间按北京时间自然日判断（标准数据时区 Asia/Shanghai）。
   */
  function recentPlayingList() {
    var base = new Date(); base.setHours(0, 0, 0, 0);
    var since = base.getTime() - (rpDays - 1) * 86400000;   // 含今天
    var out = [];
    stdEligibleGames().forEach(function (row) {
      var g = row.g, s = row.s;
      if (!rpMatchFilter(s)) return;
      // 最后一次游玩时间：标准游戏顶层优先，回退到该 source
      var iso = g.lastPlayedAt || s.lastPlayedAt;
      var lastDate = stdBjDate(iso);
      if (!lastDate) return;
      if (new Date(lastDate + 'T00:00:00').getTime() < since) return;   // 超出最近 N 天
      out.push({
        g: g, s: s,
        lastDate: lastDate,
        minutes: (s.totalMinutes || 0),
        cover: g.cover || '',
        title: g.title || ''
      });
    });
    out.sort(function (a, b) {
      if (a.lastDate !== b.lastDate) return a.lastDate < b.lastDate ? 1 : -1;
      return b.minutes - a.minutes;
    });
    return out;
  }

  function recentPlayingHtml() {
    var rows = recentPlayingList();
    if (!rows.length) {
      return '<div class="a-desc">最近 ' + rpDays + ' 天没有游玩记录。' +
        '（按每款游戏最后一次游玩时间判断；隐藏、应用、非单机手机不计入）</div>';
    }

    var cards = rows.map(function (r) {
      var pm = stdPlatMeta(r.s.platform);
      return '<div class="rp-card" data-ns-game="' + esc(String(r.s.externalId || '')) + '">' +
        '<img class="rp-cover" src="' + esc(r.cover) + '" alt="" loading="lazy">' +
        '<div class="rp-body">' +
          '<div class="rp-name" title="' + esc(r.title) + '">' + esc(r.title) + '</div>' +
          '<div class="rp-meta">' +
            '<span class="p-tag rp-pl" style="background:' + pm.color + '">' + esc(pm.name) + '</span>' +
            '<span class="rp-when">' + esc(r.lastDate) + ' · ' + esc(agoText(r.lastDate)) + '</span>' +
            '<span class="rp-stat dim">累计 ' + formatMinutes(r.minutes) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    return '<div class="tl-note">最近 ' + rpDays + ' 天里有 <b>' + rows.length + '</b> 款游戏有游玩记录，' +
        '按最后一次游玩时间倒序（北京时间）。隐藏、应用、非单机手机不计入；' +
        '更早的记录看下面的<b>游玩时间轴</b>和<b>时长排行</b>。</div>' +
      '<div class="rp-grid">' + cards + '</div>';
  }

  function recentPlayingPanel() {
    return '<div class="panel" id="panel-recent"><h3>最近在玩 · 最近 7 天</h3>' +
      '<div class="tl-bar">' +
        '<span class="tl-lb">只看</span>' +
        '<select class="year-select" id="rp-filter">' + tlFilterOpts(rpFilter) + '</select>' +
      '</div>' +
      '<div id="rp-box">' + recentPlayingHtml() + '</div>' +
    '</div>';
  }

  function refreshRecentPlaying() {
    var box = document.getElementById('rp-box');
    if (box) box.innerHTML = recentPlayingHtml();
  }

  /* ============ Top 游戏排行 ============
   * 2026-11-18 改为直接读标准数据：一行 = 一款标准游戏，按该游戏 source 总时长降序。
   * 0 时长的游戏不进榜；默认展示 10 款，点「展开更多」每次 +10，可看到全部。
   */
  var topFilter = 'all';
  var topLimit = 10;        // 默认 10，每次展开 +10，无封顶

  function topMatchFilter(p) {
    if (topFilter === 'all') return true;
    if (topFilter === 'nintendo') return isNintendoPlatform(p.platform);
    if (topFilter === 'retro') return isRaPlatform(p.platform);
    if (topFilter === 'emu') return isEmuPlatform(p.platform);
    return p.platform === topFilter;
  }

  /** 榜单：[{ g, s, minutes }]，按时长降序 */
  function topGamesList() {
    var out = [];
    stdEligibleGames().forEach(function (row) {
      if (!topMatchFilter(row.s)) return;
      var m = Number(row.s.totalMinutes) || 0;
      if (m <= 0) return;                        // 没时长的没有排名意义
      out.push({ g: row.g, s: row.s, minutes: m });
    });
    out.sort(function (a, b) { return b.minutes - a.minutes; });
    return out;
  }

  function topHtml() {
    var rows = topGamesList();
    if (!rows.length) return '<div class="a-desc">这个筛选下没有带时长的游戏。</div>';
    var shown = rows.slice(0, topLimit);
    var max = rows[0].minutes;                   // 基准固定为榜首，展开后进度条不跟着变
    var totalAll = rows.reduce(function (s, r) { return s + r.minutes; }, 0);
    var topSum = shown.reduce(function (s, r) { return s + r.minutes; }, 0);

    var lis = shown.map(function (r, i) {
      var pm = stdPlatMeta(r.s.platform);
      var pct = Math.max(2, Math.round(r.minutes / max * 100));
      return '<div class="top-row" data-ns-game="' + esc(String(r.s.externalId || '')) + '">' +
        '<span class="top-rank' + (i < 3 ? ' t' + (i + 1) : '') + '">' + (i + 1) + '</span>' +
        '<img class="top-cover" src="' + esc(r.g.cover || '') + '" alt="" loading="lazy">' +
        '<div class="top-main">' +
          '<div class="top-line">' +
            '<span class="top-name" title="' + esc(r.g.title) + '">' + esc(r.g.title) + '</span>' +
            '<span class="p-tag top-pl" style="background:' + pm.color + '">' + esc(pm.name) + '</span>' +
            '<span class="top-min">' + formatMinutes(r.minutes) + '</span>' +
          '</div>' +
          '<div class="top-track"><div class="top-fill" style="width:' + pct + '%;background:' + pm.color + '"></div></div>' +
        '</div>' +
      '</div>';
    }).join('');

    var more = rows.length > topLimit
      ? '<button class="src-btn tl-more" id="top-more">展开更多（还有 ' + (rows.length - topLimit) + ' 款）</button>'
      : '<div class="day-hint">已显示全部 ' + rows.length + ' 款</div>';

    return '<div class="tl-note">共 <b>' + rows.length + '</b> 款有记录时长，当前显示前 ' + shown.length +
        ' 款，占了全部时长的 <b>' + Math.round(topSum / totalAll * 100) + '%</b>。' +
        '隐藏、应用、非单机手机不计入。</div>' +
      lis + more;
  }

  function topPanel() {
    return '<div class="panel" id="panel-top"><h3>游戏时长排行</h3>' +
      '<div class="tl-bar">' +
        '<span class="tl-lb">只看</span>' +
        '<select class="year-select" id="top-filter">' + tlFilterOpts(topFilter) + '</select>' +
      '</div>' +
      '<div id="top-box">' + topHtml() + '</div>' +
    '</div>';
  }

  function refreshTop() {
    var box = document.getElementById('top-box');
    if (box) box.innerHTML = topHtml();
  }

  /* ---- 生涯页左侧目录（2026-10-19：面板多了要能跳、滚动时高亮当前面板） ---- */
  var CAREER_NAV = [
    { id: 'panel-recent',   name: '最近在玩' },
    { id: 'panel-top',      name: '时长排行' },
    { id: 'panel-year',     name: '年度统计' },
    { id: 'panel-timeline', name: '游玩时间轴' },
    { id: 'panel-dist',     name: '平台分布' },
  ];

  function careerNavHtml() {
    return '<div class="cn-title">本页内容</div>' +
      CAREER_NAV.map(function (n) {
        return '<div class="cn-item" data-panel="' + esc(n.id) + '">' + esc(n.name) + '</div>';
      }).join('');
  }

  function bindCareerNav() {
    var nav = document.getElementById('career-nav');
    if (!nav) return;
    [].forEach.call(nav.querySelectorAll('[data-panel]'), function (it) {
      it.addEventListener('click', function () {
        var target = document.getElementById(it.getAttribute('data-panel'));
        if (!target) return;
        var y = target.getBoundingClientRect().top + window.pageYOffset - 12;
        window.scrollTo({ top: y, behavior: 'smooth' });
      });
    });
    // 用赋值而不是 addEventListener：每次重绘只保留一个监听，不会越绑越多
    window.onscroll = careerNavSpy;
    careerNavSpy();
  }

  /** 滚动时把「当前正在看的面板」在左侧高亮出来 */
  function careerNavSpy() {
    var nav = document.getElementById('career-nav');
    if (!nav || currentPage !== 'career') return;
    var items = [].slice.call(nav.querySelectorAll('[data-panel]'));
    var best = items[0];
    items.forEach(function (it) {
      var p = document.getElementById(it.getAttribute('data-panel'));
      if (p && p.getBoundingClientRect().top <= 140) best = it;
    });
    items.forEach(function (it) {
      it.className = 'cn-item' + (it === best ? ' on' : '');
    });
  }

  function renderCareer() {
    var el = document.getElementById('career-content');

    // 无数据：显示引导（与游戏库一致）。2026-12-24 起生涯数据读标准库，不再看旧 DATA。
    if (!(window.GAME_DATA_STANDARD || []).length) {
      el.innerHTML = '<div class="placeholder"><div class="big">[ ~ ]</div><h2>还没有生涯数据</h2>' +
        '<p>先去「导入」页连接 Steam，拉取成功后这里会展示你的游戏生涯统计。</p></div>';
      return;
    }

    var k = computeKPIs();
    var dist = platformDistribution();

    var maxDist = dist.length ? dist[0].minutes : 1;
    var distHtml = dist.map(function (r) {
      var pct = Math.max(2, Math.round(r.minutes / maxDist * 100));
      return '<div class="pdist-row">' +
        '<div class="pdist-name">' + esc(r.platform.name) + '</div>' +
        '<div class="pdist-track"><div class="pdist-fill" style="width:' + pct + '%;background:' + r.platform.color + '">' +
          formatMinutes(r.minutes) + '</div></div></div>';
    }).join('');

    el.innerHTML =
      '<div class="career-layout">' +
      // 左侧目录（用户 2026-10-19：面板多了要能跳）
      '<nav class="career-nav" id="career-nav">' + careerNavHtml() + '</nav>' +
      '<div class="career-main">' +
      '<div class="kpi-row">' +
        kpiCard('游戏总数', k.games, '', '已收录于本地') +
        kpiCard('总时长', formatMinutes(k.total), '', '累计游玩分钟') +
        kpiCard('已解锁成就', k.achUnlocked, '/ ' + k.achTotal, '已解锁 / 总数') +
        kpiCard('平台数', k.platforms, '', '跨平台聚合') +
      '</div>' +
      // 面板顺序（用户 2026-10-19 定；近12周已按用户 2026-10-21 要求删除；年度统计 2026-10-21 重设计）：
      // 最近在玩 → 时长排行 → 年度 → 时间轴 → 平台分布（最末）
      recentPlayingPanel() +
      topPanel() +
      '<div class="panel" id="panel-year"><h3>年度统计</h3>' +
        '<div class="year-bar"><span style="color:var(--text-2);font-size:13px">选择年份</span>' +
          '<select class="year-select" id="year-select"></select></div>' +
        '<div id="year-stats" class="muted">统计加载中…</div>' +
      '</div>' +
      '<div class="panel" id="panel-timeline"><h3>游玩时间轴 · 跨平台</h3>' +
        '<div class="tl-bar">' +
          '<span class="dbar-toggle">' +
            '<button class="cal-nav rng' + (tlMode === 'month' ? ' on' : '') + '" data-tl-mode="month">按月</button>' +
            '<button class="cal-nav rng' + (tlMode === 'first' ? ' on' : '') + '" data-tl-mode="first">首次游玩</button>' +
          '</span>' +
          '<span class="tl-lb">只看</span>' +
          '<select class="year-select" id="tl-filter">' + tlFilterOpts() + '</select>' +
          '<button class="cal-nav rng tl-cleared-btn' + (careerTlCleared ? ' on' : '') + '" id="tl-cleared" title="只显示已通关的游戏">已通关</button>' +
        '</div>' +
        '<div id="tl-box">' + timelineHtml() + '</div>' +
      '</div>' +
      '<div class="panel" id="panel-dist"><h3>平台时长分布</h3>' + distHtml + '</div>' +
      '</div></div>';

    bindCareerNav();
    loadYearStats('');
    var sel = document.getElementById('year-select');
    if (sel) {
      sel.addEventListener('change', function () { loadYearStats(sel.value); });
    }
    var tlf = document.getElementById('tl-filter');
    if (tlf) {
      tlf.addEventListener('change', function () {
        careerTlFilter = tlf.value;
        careerTlMonths = 6;                      // 换筛选从头开始
        careerFirstYears = 1;
        refreshTimeline();
      });
    }
    var clearedBtn = document.getElementById('tl-cleared');
    if (clearedBtn) {
      clearedBtn.addEventListener('click', function () {
        careerTlCleared = !careerTlCleared;
        clearedBtn.classList.toggle('on', careerTlCleared);
        clearedBtn.setAttribute('aria-pressed', careerTlCleared ? 'true' : 'false');
        careerTlMonths = 6; careerFirstYears = 1;  // 换筛选从头开始
        refreshTimeline();
      });
    }
    var rpf = document.getElementById('rp-filter');
    if (rpf) {
      rpf.addEventListener('change', function () {
        rpFilter = rpf.value;
        refreshRecentPlaying();
      });
    }
    var topf = document.getElementById('top-filter');
    if (topf) {
      topf.addEventListener('change', function () {
        topFilter = topf.value;
        topLimit = 10;                           // 换筛选从头展示
        refreshTop();
      });
    }
  }

  /** 时间轴的平台下拉：从标准数据收集真正有数据的平台 */
  function tlFilterOpts(current) {
    var cur = current || careerTlFilter;
    var seen = {};
    (window.GAME_DATA_STANDARD || []).forEach(function (g) {
      var s = (g.sources || [])[0] || {};
      if (s.platform) seen[s.platform] = 1;
    });
    var groups = [
      { id: 'all', name: '全部平台' },
      { id: 'steam', name: 'Steam' },
      { id: 'xbox', name: 'Xbox' },
      { id: 'epic', name: 'Epic' },
      { id: 'nintendo', name: 'Nintendo（三台主机）' },
      { id: 'retro', name: 'Retro 老游戏' },
      { id: 'pc', name: 'PC（Playnite）' },
      { id: 'emu', name: '模拟器' },
    ].filter(function (g) {
      if (g.id === 'all') return true;
      return Object.keys(seen).some(function (pid) {
        if (g.id === 'nintendo') return isNintendoPlatform(pid);
        if (g.id === 'retro') return isRaPlatform(pid);
        if (g.id === 'emu') return isEmuPlatform(pid);
        return pid === g.id;
      });
    });
    return groups.map(function (g) {
      return '<option value="' + g.id + '"' + (g.id === cur ? ' selected' : '') + '>' + esc(g.name) + '</option>';
    }).join('');
  }

  function refreshTimeline() {
    var box = document.getElementById('tl-box');
    if (box) box.innerHTML = timelineHtml();
  }

  /* ---- 年度统计 v2（2026-10-21 设计定稿）----
   * 指标与口径见 importers/year_stats.mjs 顶部注释；手机不参与。
   * 数据由服务端 /api/stats/year 纯本地聚合（任天堂按天 + Xbox 成就明细都在服务端磁盘上）。
   */
  var yearStatsCache = {};

  function yearBarRow(name, count, max, color) {
    var pct = Math.max(2, Math.round(count / (max || 1) * 100));
    return '<div class="pdist-row">' +
      '<div class="pdist-name">' + esc(name) + '</div>' +
      '<div class="pdist-track"><div class="pdist-fill" style="width:' + pct + '%;background:' + (color || 'var(--accent)') + '">' +
        count + ' 款</div></div></div>';
  }

  /** 标题 → 封面 本地映射（给 100% 列表等文字行补图标；读标准数据，不发请求） */
  function coverByTitle() {
    var map = {};
    (window.GAME_DATA_STANDARD || []).forEach(function (g) {
      if (g.cover && g.title) map[String(g.title).toLowerCase()] = g.cover;
    });
    return map;
  }

  /**
   * 今年通关过的游戏（2026-12-05 加）：通关标识 + 首次/最后游玩落在所选年份。
   * 有 firstPlayedAt 用首次，否则退到 lastPlayedAt（北京时间自然日）；一款只出现一次。
   * 角标 = 该游戏总时长。隐藏 / 应用 / 非单机手机过滤口径同 stdEligibleGames。
   */
  function yearClearedGames(year) {
    var y = String(year || '');
    if (!y) return [];
    var out = [];
    stdEligibleGames().forEach(function (row) {
      var g = row.g, s = row.s;
      if (!stdIsCleared(g, s)) return;
      var anchor = g.firstPlayedAt || g.lastPlayedAt;
      var d = stdBjDate(anchor);
      if (!d || d.slice(0, 4) !== y) return;
      var min = Number(g.totalPlaytimeMinutes) || 0;
      if (!min) (g.sources || []).forEach(function (src) { min += Number(src.totalMinutes) || 0; });
      out.push({ g: g, s: s, first: d, minutes: min });
    });
    out.sort(function (a, b) { return b.minutes - a.minutes; });
    return out;
  }

  function renderYearStats(j) {
    var box = document.getElementById('year-stats');
    if (!box) return;
    var html = '';

    html += '<div class="kpi-row">' +
      kpiCard('今年玩过', j.playedTotal, ' 款', '最后游玩在今年 · 时长 ≥1 小时') +
      kpiCard('今年新玩', j.newTotal, ' 款', '玩过里面今年首次的 · 同样 ≥1 小时') +
      kpiCard('今年成就', j.achTotal, ' 个', '按解锁日期') +
      kpiCard('今年时长 · 任天堂', formatMinutes(j.nintendo.totalMinutes || 0), '', '按天记录 · ' + (j.nintendo.daysPlayed || 0) + ' 天') +
    '</div>';

    // 各平台今年玩过 · 柱状对比（用户 2026-10-21 加）
    var colors = { Steam: '#1b9be8', Xbox: '#3ea743', Retro: '#c86428', '任天堂': '#d43d3d', Epic: '#6d6d6d', 'PC': '#7c5cff', '模拟器': '#2f9e77' };
    var playedRows = j.byPlatform.filter(function (p) { return p.played > 0; });
    if (playedRows.length) {
      var maxP = Math.max.apply(null, playedRows.map(function (p) { return p.played; }));
      html += '<div class="year-block"><div class="year-block-title">各平台今年玩过</div>' +
        playedRows.map(function (p) { return yearBarRow(p.name, p.played, maxP, colors[p.name]); }).join('') +
        '</div>';
    } else {
      html += '<div class="year-block muted">今年还没有各平台的游玩记录。</div>';
    }

    // 今年 100% 达成（没有就整块隐藏）
    var cMap = coverByTitle();
    if (j.hundred && j.hundred.length) {
      html += '<div class="year-block"><div class="year-block-title">今年 100% 达成 · ' + j.hundred.length + ' 款</div>' +
        j.hundred.map(function (h) {
          var cv = cMap[String(h.title).toLowerCase()] || '';
          return '<div class="hundred-row">' +
            (cv ? '<img class="hundred-cover" src="' + esc(cv) + '" alt="" loading="lazy">' : '<span class="hundred-cover hundred-nocover"></span>') +
            '<span class="hundred-name">' + esc(h.title) + '</span>' +
            '<span class="hundred-meta">' + esc(h.platform) + ' · ' + esc(h.date) + '</span></div>';
        }).join('') + '</div>';
    }

    // 今年最上头（有按天日历 + 已通关 + 活跃≥3天，按活跃期日均排序）：前 5 款；兼容旧数据只有 topStreak
    var ni = j.nintendo || {};
    var tops = (ni.topStreaks && ni.topStreaks.length) ? ni.topStreaks : (ni.topStreak ? [ni.topStreak] : []);
    if (tops.length) {
      var hotLines = tops.map(function (t, hi) {
        var hotCv = cMap[String(t.title).toLowerCase()] || '';
        var ptag = t.platform ? '<span class="p-tag" style="background:' + stdPlatMeta(t.platform).color + '">' + esc(stdPlatMeta(t.platform).name) + '</span> ' : '';
        var meta;
        if (t.avgPerActiveDay !== undefined) {
          // 新口径：日均为主；活跃天数为辅（中间断档不惩罚），最长连续仅作补充展示
          meta = '日均 <b>' + formatMinutes(t.avgPerActiveDay) + '</b>' +
            (t.peakMinutes ? ' · 峰值 <b>' + formatMinutes(t.peakMinutes) + '</b>' : '') +
            ' · 活跃 <b>' + t.activeDays + '</b> 天' +
            (t.streak ? '（最长连续 <b>' + t.streak + '</b> 天）' : '') +
            '，今年共 <b>' + formatMinutes(t.minutes) + '</b>';
        } else {
          // 兼容线上尚未重生成的旧数据
          meta = '连续 <b>' + t.streak + '</b> 天没放下，今年共玩 <b>' + formatMinutes(t.minutes) + '</b>（' + t.days + ' 天有记录）';
        }
        // 和标准页一致：原名为主，中文名作灰色小字并列（无中文名、或与原名相同则不显示）
        var zh = t.nameZh && t.nameZh !== t.title ? t.nameZh : '';
        var nameHtml = '<b>' + esc(t.title) + '</b>' +
          (zh ? '<span class="hot-zh">' + esc(zh) + '</span>' : '');
        return '<div class="hot-line">' +
          (hotCv ? '<img class="hundred-cover" src="' + esc(hotCv) + '" alt="" loading="lazy">' : '') +
          '<span class="hot-text">' + (hi + 1) + '. ' + ptag + nameHtml + '　' + meta + '</span>' +
        '</div>';
      }).join('');
      html += '<div class="year-block year-hot">' +
        '<div class="year-block-title">今年最上头 · 前 ' + tops.length + ' 名</div>' +
        hotLines + '</div>';
    }

    // 今年通关过的游戏（2026-12-05 加）：一款一张封面卡，角标 = 该游戏总时长
    var selEl = document.getElementById('year-select');
    var clearY = String(j.year || (selEl && selEl.value) || '');
    var clearedList = yearClearedGames(clearY);
    if (clearedList.length) {
      html += '<div class="year-block"><div class="year-block-title">今年通关过的游戏 · ' + clearedList.length + ' 款</div>' +
        '<div class="fc-grid">' + clearedList.map(function (r) {
          return fcCardHtml(r, formatMinutes(r.minutes), '总时长 ' + formatMinutes(r.minutes));
        }).join('') + '</div></div>';
    }

    html += '<div class="year-note">数据来自标准数据；隐藏项 / 应用 / 手机不参与。「玩过」= 最后游玩时间在今年且总时长 ≥1 小时（无时长数据的不剔除，Epic 没有游玩数据不参与）；' +
      '「新玩」= 在「玩过」里面，首次游玩 / 首个成就 / 新领落在今年 —— 所以新玩一定不超过玩过。' +
      '「最上头」= 今年已通关的游戏里，有按天日历的平台按「活跃期日均时长」排序的前 5 款（当天 ≥30 分钟算活跃，至少 3 天才参与，单日峰值辅助参考）；未通关（多为弃坑）不参与。' +
      '「通关过的游戏」= 打了通关标识，且首次游玩（没有则用最后游玩）落在今年；角标为该游戏总时长。没有真实通关日期，属于近似口径。</div>';

    box.className = '';
    box.innerHTML = html;
  }

  function loadYearStats(year) {
    var sel = document.getElementById('year-select');
    var box = document.getElementById('year-stats');
    if (!box) return;
    // 线上只读版：打包时已把各年份聚合结果算好放进 data_year.js（window.GAME_DATA_YEAR）
    if (window.GH_STATIC) {
      var sd = window.GAME_DATA_YEAR || null;
      var keys = sd && sd.stats ? Object.keys(sd.stats) : [];
      if (!keys.length) {
        if (sel) sel.innerHTML = '<option value="">—</option>';
        box.className = 'muted';
        box.innerHTML = '线上版暂无年度统计数据。';
        return;
      }
      var sy = String(year || sd.defaultYear || keys[keys.length - 1]);
      var sj = sd.stats[sy];
      fillYearSelect(sd.years || keys, sy);
      if (!sj) {
        box.className = 'muted';
        box.innerHTML = '该年份暂无统计数据。';
        return;
      }
      box.className = '';
      renderYearStats(sj);
      return;
    }
    var cacheKey = String(year || '');
    if (yearStatsCache[cacheKey]) {
      var c = yearStatsCache[cacheKey];
      fillYearSelect(c.years, c.year);
      renderYearStats(c);
      return;
    }
    box.className = 'muted';
    box.innerHTML = '统计加载中…';
    fetch('/api/stats/year' + (year ? '?year=' + encodeURIComponent(year) : ''))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || '统计失败');
        yearStatsCache[cacheKey] = j;
        fillYearSelect(j.years, j.year);
        renderYearStats(j);
      })
      .catch(function (e) {
        box.className = 'muted';
        box.innerHTML = '统计读取失败：' + esc(e.message);
      });
  }

  function fillYearSelect(years, current) {
    var sel = document.getElementById('year-select');
    if (!sel) return;
    var list = (years || []).slice().reverse();
    sel.innerHTML = list.map(function (y) {
      return '<option value="' + esc(y) + '"' + (String(y) === String(current) ? ' selected' : '') + '>' + esc(y) + ' 年</option>';
    }).join('');
  }

  /* ============ 游戏数据库（docs/03 §16.7：库列表 + 手动添加向导） ============ */
  var DB = null;              // 游戏库数据（懒加载一次，改库后清掉重新拉）
  var dbFilter = 'all';
  var dbSort = 'name';

  function dbSlug(name) {
    var s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s || ('game-' + Date.now());
  }

  function dbLoad(force) {
    if (DB && !force) return Promise.resolve(DB);
    return fetch('/api/library').then(function (r) { return r.json(); }).then(function (j) {
      DB = (j && j.games) || [];
      return DB;
    }).catch(function () { DB = []; return DB; });
  }

  /** 搜索归一化：去掉重音符号（Pokémon → pokemon，搜 poke 也能命中）+ 全角转半角 + 小写 */
  function dbNorm(s) {
    return String(s == null ? '' : s)
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/ß/g, 'ss')
      .toLowerCase();
  }

  /** 搜索命中：展示名 + 中英文名 + 别名 + 各平台原名，中英文都认；人名里的重音符号不影响匹配 */
  function dbMatch(g, q) {
    if (!q) return true;
    var parts = [g.displayName, g.names && g.names.en, g.names && g.names.zh,
      g.names && g.names.zhHans, g.names && g.names.zhHant, g.names && g.names.ja]
      .concat(g.aliases || [])
      .concat((g.platforms || []).map(function (p) { return p.name; }));
    return dbNorm(parts.filter(Boolean).join(' ')).indexOf(dbNorm(q)) >= 0;
  }

  function dbHasPlatform(g, p) { return (g.platforms || []).some(function (x) { return x.platform === p; }); }

  /* ---- 平台展示名：库内平台值 → 中文短名（NDS / 3DS / GBA / 街机…） ---- */
  var DB_PLAT_NAME = {
    steam: 'Steam', xbox: 'Xbox', epic: 'Epic Games', pc: 'PC',
    'nintendo-switch': 'Switch', 'nintendo-switch2': 'Switch 2', 'nintendo-3ds': '3DS',
    'nintendo-wiiu': 'Wii U', 'nintendo-ds': 'NDS',
  };
  var DB_PLAT_ZH = {
    nes: 'FC/NES', fds: 'FC磁碟机', snes: 'SFC/SNES', sfc: 'SFC/SNES', gba: 'GBA', gb: 'GB',
    gbc: 'GBC', ds: 'NDS', '3ds': '3DS', psp: 'PSP', ps1: 'PS1', ps2: 'PS2', wii: 'Wii',
    gc: 'NGC', md: 'MD', sms: 'SMS', gg: 'GG', ngp: 'NGP', ngpc: 'NGPC', n64: 'N64',
    dc: 'DC', saturn: '土星', pce: 'PCE', vb: 'Virtual Boy', ws: 'WonderSwan', wsc: 'WonderSwan Color',
    lynx: 'Lynx', atari2600: 'Atari 2600', atari7800: 'Atari 7800', '32x': '32X',
    sg1000: 'SG-1000', neogeocd: 'NeoGeo CD', segacd: 'Mega CD', pcecd: 'PCE-CD',
    arcade: '街机', arc: '街机',
  };
  function dbPlatName(p) {
    var id = String(p || '');
    if (DB_PLAT_NAME[id]) return DB_PLAT_NAME[id];
    var m = /^(?:ra|emu|gamedb)-(.+)$/.exec(id);
    if (m && DB_PLAT_ZH[m[1]]) return DB_PLAT_ZH[m[1]];
    if (m) return m[1].toUpperCase();
    return getPlatform(id).name;
  }

  /** Epic 无名 offer 的库内条目：displayName 是一串十六进制 hash，对用户没有意义 */
  var DB_HEX_RE = /^[0-9a-f]{16,}$/i;
  // Demo / 试玩版 / 测试版名字（用户 2026-12-21：数据库列表默认不显示这些）
  var DB_DEMO_RE = /\b(demo|beta|trial)\b|(体験|体验|試玩|试玩|预览|預覽|測試|测试)版|抢先体验|搶先體驗/i;
  /** 数据库列表默认不显示的条目：epic = 无名十六进制；unknown = 识别不出的 '???'；demo = Demo/体验版/测试版 */
  function dbHiddenKind(g) {
    var name = String(g.displayName || '');
    if (DB_HEX_RE.test(name)) return 'epic';
    if (/^[?？\s]+$/.test(name)) return 'unknown';
    if (DB_DEMO_RE.test(name)) return 'demo';
    return '';
  }

  /** 平台筛选下拉：按库内实际出现过的平台动态生成（含各主机），保留跨平台/待补全两项 */
  function dbRenderFilterOptions(games) {
    var el = document.getElementById('db-filter');
    if (!el) return;
    var count = {};
    games.forEach(function (g) {
      (g.platforms || []).forEach(function (p) { count[p.platform] = (count[p.platform] || 0) + 1; });
    });
    var PRIO = { steam: 0, xbox: 1, epic: 2, pc: 3, 'nintendo-switch': 4, 'nintendo-switch2': 5, 'nintendo-3ds': 6 };
    var keys = Object.keys(count).sort(function (a, b) {
      var pa = PRIO[a] !== undefined ? PRIO[a] : 100, pb = PRIO[b] !== undefined ? PRIO[b] : 100;
      if (pa !== pb) return pa - pb;
      return count[b] - count[a];
    });
    var html = '<option value="all">全部平台</option>';
    keys.forEach(function (k) {
      html += '<option value="' + esc(k) + '">' + esc(dbPlatName(k)) + '（' + count[k] + '）</option>';
    });
    html += '<option value="multi">跨平台（多平台同一款）</option>';
    html += '<option value="nometadata">元数据待补全</option>';
    var cur = dbFilter;
    el.innerHTML = html;
    if (cur && (cur === 'all' || count[cur] || cur === 'multi' || cur === 'nometadata')) el.value = cur;
    else { dbFilter = 'all'; el.value = 'all'; }
  }

  function renderDatabase() {
    var statsEl = document.getElementById('db-stats');
    var listEl = document.getElementById('db-list');
    listEl.innerHTML = '<div class="db-add-hint">正在读取游戏库…</div>';
    dbLoad().then(function (games) {
      // 默认隐藏：Epic 无名条目（十六进制 hash）、识别不出的问号名、Demo / 体验版 / 测试版（见 dbHiddenKind）
      var hiddenEpic = 0, hiddenNoise = 0;
      var visible = games.filter(function (g) {
        var kind = dbHiddenKind(g);
        if (!kind) return true;
        if (kind === 'epic') hiddenEpic += 1; else hiddenNoise += 1;
        return false;
      });
      var hiddenCount = games.length - visible.length;
      dbRenderFilterOptions(visible);
      var q = String(document.getElementById('db-search').value || '').trim().toLowerCase();
      var list = visible.filter(function (g) {
        if (!dbMatch(g, q)) return false;
        if (dbFilter === 'all') return true;
        if (dbFilter === 'multi') return (g.platforms || []).length > 1;
        if (dbFilter === 'nometadata') return !g.releaseDate;
        return dbHasPlatform(g, dbFilter);
      });
      if (dbSort === 'recent') {
        list.sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); });
      } else if (dbSort === 'ach') {
        list.sort(function (a, b) { return ((b.achievements || {}).total || 0) - ((a.achievements || {}).total || 0); });
      } else {
        list.sort(function (a, b) { return String(a.displayName || '').localeCompare(String(b.displayName || ''), 'zh'); });
      }

      var multi = visible.filter(function (g) { return (g.platforms || []).length > 1; }).length;
      var zh = visible.filter(function (g) { return g.names && g.names.zh; }).length;
      var noMeta = visible.filter(function (g) { return !g.releaseDate; }).length;
      var ach = visible.filter(function (g) { return g.achievements && g.achievements.hasAchievements; }).length;
      statsEl.innerHTML =
        '<span>收录 <b>' + visible.length + '</b> 款</span>' +
        '<span>跨平台同名 <b>' + multi + '</b> 款</span>' +
        '<span>有中文名 <b>' + zh + '</b> 款</span>' +
        '<span>有成就 <b>' + ach + '</b> 款</span>' +
        '<span>元数据待补全 <b>' + noMeta + '</b> 款</span>' +
        (hiddenCount ? '<span style="opacity:.7">已隐藏无意义条目 <b>' + hiddenCount + '</b> 款（Epic 无名 ' + hiddenEpic + ' ／ 问号名与 Demo·体验版 ' + hiddenNoise + '）</span>' : '') +
        '<span style="opacity:.7">当前显示 ' + list.length + ' 款</span>';

      if (!visible.length) {
        listEl.innerHTML = '<div class="placeholder"><div class="big">[ + ]</div><h2>游戏库还是空的</h2>' +
          '<p>点右上角「添加游戏」，或先去「导入」页拉取平台数据（拉取后会自动补库）。</p></div>';
        return;
      }
      if (!list.length) { listEl.innerHTML = '<div class="db-add-hint">没有匹配的游戏。</div>'; return; }

      listEl.innerHTML = list.map(function (g) {
        var cover = g.cover ? '<img class="db-cover" src="' + g.cover + '" alt="">'
          : '<div class="db-cover"></div>';
        var plats = (g.platforms || []).map(function (p) {
          return '<span class="db-tag">' + esc(dbPlatName(p.platform)) + '</span>';
        }).join('');
        var bits = [];
        if (g.releaseDate) bits.push(g.releaseDate.slice(0, 4) + ' 年');
        if (g.achievements && g.achievements.hasAchievements) bits.push('成就 ' + (g.achievements.total || 0) + ' 个');
        if ((g.developers || []).length) bits.push(g.developers[0]);
        if (!g.releaseDate) bits.push('元数据待补全');
        var alias = (g.aliases || []).length ? '别名：' + g.aliases.join('、') : '';
        var warn = !g.releaseDate ? ' warn' : '';
        return '<div class="db-row" data-id="' + esc(g.id) + '">' + cover +
          '<div class="db-main"><div class="db-name">' + esc(g.displayName || g.id) + '</div>' +
          '<div class="db-sub">' + plats + '<span class="db-tag' + warn + '">' + esc(bits.join(' · ')) + '</span></div>' +
          (alias ? '<div class="db-sub">' + esc(alias) + '</div>' : '') + '</div></div>';
      }).join('');
      [].forEach.call(listEl.querySelectorAll('.db-row'), function (el) {
        el.addEventListener('click', function () {
          var g = list.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
          if (g) dbOpenEdit(g);   // 点进列表直接开编辑弹窗（省掉中间详情页）
        });
      });
    });
  }

  /* ===== 编辑资料弹窗 ===== */
  var dbEditId = null;
  // 四语种名称基准（打开弹窗时从 work_name 读取）：保存时只提交有改动的语种。
  var dbEditNames = { 'zh-Hans': '', 'zh-Hant': '', en: '', ja: '' };

  function dbGetGame(id) {
    return (DB || []).filter(function (g) { return g.id === id; })[0] || null;
  }

  function dbOpenEdit(g, opts) {
    dbEditId = g.id;
    dbYdDraft = null;   // 换了作品 / 重开弹窗：上次游典补的草稿提示作废
    if (!(opts && opts.keepOrigin)) dbMergeOriginId = g.id;
    if (dbMergeNotice && dbMergeNotice.rootId !== g.id) dbMergeNotice = null;
    // 弹窗头部：封面 + 名字 + 平台，确认在改哪款
    var head = '<div class="db-e-head">' +
      (g.cover ? '<img src="' + esc(g.cover) + '" alt="">'
               : '<div class="db-e-cover"></div>') +
      '<div class="db-e-ht"><div class="db-e-hn">' + esc(g.displayName || g.id) + '</div>' +
      '<div class="db-e-hp">' + esc((g.platforms || []).map(function (p) { return dbPlatName(p.platform); }).join(' · ')) + '</div></div></div>';
    // 手动补封面（2026-11-29）：canvas 竖版裁剪，所见即所得，上传即生效（2026-12-21 移到弹窗最下方）
    var coverBox =
      '<div class="db-cup">' +
        '<div class="db-cup-stage"><canvas id="db-cup-canvas" width="240" height="240"></canvas></div>' +
        '<div class="db-cup-side">' +
          '<div class="db-add-hint" style="margin:0 0 6px">手动补封面：选一张图，拖动 / 缩放调整，预览就是最终效果（存成 600×600 方图）。上传后自动存库并刷新标准数据，立即生效。</div>' +
          '<input id="db-cup-file" type="file" accept="image/*" class="db-cup-file">' +
          (g.cover ? '<button class="src-btn db-cup-use" id="db-cup-use" type="button">沿用库里这张图</button>' : '') +
          '<div class="db-cup-zoom"><span>缩放</span><input id="db-cup-zoom" type="range" min="1" max="4" step="0.01" value="1" disabled></div>' +
          '<button class="src-btn" id="db-cup-upload" type="button" disabled>上传并生效</button>' +
          '<div id="db-cup-hint" class="db-add-hint" style="margin:4px 0 0"></div>' +
        '</div>' +
      '</div>';
    // 手补横幅（2026-12-21）：与手补封面同一套裁剪体验，形状 460:215（导出 920×430），写 headerImage
    var bannerManualBox =
      '<div class="db-cup bn">' +
        '<div class="db-cup-stage"><canvas id="db-bnr-canvas" width="460" height="215"></canvas></div>' +
        '<div class="db-cup-side">' +
          '<div class="db-add-hint" style="margin:0 0 6px">手动补横幅：选一张图，拖动 / 缩放调整，预览就是最终效果（存成 920×430 横图，写进 headerImage，网格视图 / 首页大卡片优先显示）。上传后自动存库并刷新标准数据，立即生效。</div>' +
          '<input id="db-bnr-file" type="file" accept="image/*" class="db-cup-file">' +
          (g.headerImage ? '<button class="src-btn db-cup-use" id="db-bnr-use" type="button">沿用库里这张横幅</button>' : '') +
          '<div class="db-cup-zoom"><span>缩放</span><input id="db-bnr-zoom" type="range" min="1" max="4" step="0.01" value="1" disabled></div>' +
          '<button class="src-btn" id="db-bnr-upload" type="button" disabled>上传并生效</button>' +
          '<div id="db-bnr-hint" class="db-add-hint" style="margin:4px 0 0"></div>' +
        '</div>' +
      '</div>';
    var row = function (key, label, val, ph, textarea) {
      var v = esc(val == null ? '' : String(val));
      var input = textarea
        ? '<textarea id="db-e-' + key + '" class="db-input" placeholder="' + esc(ph || '') + '">' + v + '</textarea>'
        : '<input id="db-e-' + key + '" class="db-input" value="' + v + '" placeholder="' + esc(ph || '') + '">';
      return '<div class="db-e-row"><label>' + label + '</label>' + input + '</div>';
    };
    // 搜索封面（2026-12-21）：一次搜出两组 —— 横幅（网格视图 / headerImage）与竖版封面（列表视图 / cover）。
    // 来源对标 aw2：Steam appdetails.header_image / library_600x900 + SteamGridDB（宽幅 460×215 与竖版 600×900）。
    // 点一张即下载并写入对应字段（手选锁），立即生效。
    var bannerBox =
      '<div class="db-hb">' +
        '<div class="db-add-hint" style="margin:0 0 6px">搜索封面：一次搜出两组——<b>横幅</b>写进 headerImage（网格视图 / 首页大卡片优先显示，不会被横框裁掉头）；<b>竖版封面</b>写进 cover（列表视图 / 弹窗头部的封面；列表按方形裁切）。来源：Steam 官方图 + SteamGridDB；老游戏可选「游典图鉴」（先搜名字→点选具体平台那款→取封面/横幅，按需查询并有缓存）。点一张即下载生效。搜到的候选会保留下来（以后打开还能直接点选），不用每次重搜。</div>' +
        '<div class="db-add-row" style="margin:8px 0 4px"><input id="db-hb-q" class="db-input" style="flex:1" value="' + esc(g.displayName || '') + '" placeholder="游戏名"></div>' +
        '<div class="db-add-row" style="margin:0 0 6px;flex-wrap:wrap">' +
          '<select id="db-hb-source" class="db-input" style="flex:1 1 120px;width:auto" title="图片来源：默认 SteamGridDB；自动=Steam+SGDB；游典图鉴适合老游戏（先搜名字，点选具体游戏后再取封面/横幅）">' +
            '<option value="sgdb" selected>源：SteamGridDB</option><option value="auto">源：自动</option><option value="steam">Steam</option>' +
            '<option value="youdian">源：游典图鉴（老游戏）</option>' +
          '</select>' +
          '<button class="src-btn" id="db-hb-search" type="button">搜索封面</button>' +
        '</div>' +
        '<div id="db-hb-hint" class="db-add-hint" style="margin:4px 0"></div>' +
        '<div id="db-hb-preview" class="db-hb-preview">' + bannerPreviewHtml(g) + '</div>' +
        '<div id="db-hb-results" class="db-hb-results"></div>' +
      '</div>';
    var listJoin = function (a) { return (a || []).join('、'); };
    // 联网查询区（2026-11-17）：手填易错，这里查 Steam/Bangumi 后把空字段一键填进下方表单。
    // 只填空白 / 假中文名，已有真值不覆盖；填入后仍需用户点「保存」才落库并锁定。
    var lookup =
      '<div class="db-edit-lookup">' +
        '<div class="db-add-hint" style="margin:0 0 6px">联网查询资料（Steam 优先，搜不到自动换 Bangumi）：查到后点一条，自动填进下方空字段，已有内容不会被覆盖，确认后再保存。Bangumi 点开后会再取详情，能补简体 / 繁体 / 英文 / 日文名、别名、发售日、厂商、类型和简介。</div>' +
        '<div class="db-add-row">' +
          '<input id="db-edit-q" class="db-input" style="flex:1" value="' + esc(g.displayName || '') + '" placeholder="游戏名">' +
          '<select id="db-edit-source" class="db-input" style="width:auto" title="数据源：自动=Steam优先，搜不到自动换 Bangumi">' +
            '<option value="auto">源：自动</option><option value="steam">Steam</option><option value="bangumi">Bangumi（多语种 + 详情）</option>' +
          '</select>' +
          '<button class="src-btn" id="db-edit-search" type="button">查询</button>' +
        '</div>' +
        '<div id="db-edit-search-hint" class="db-add-hint" style="margin:4px 0"></div>' +
        '<div id="db-edit-results" class="db-results"></div>' +
      '</div>';
    // 四语种名称：优先用统一库上已有的分语种字段；随后再异步从 SQLite work_name 拉权威值覆盖。
    var nz = g.names || {};
    var initZhHans = nz.zhHans || '';
    var initZhHant = nz.zhHant || '';
    var initEn = nz.en || '';
    var initJa = nz.ja || '';
    dbEditNames = { 'zh-Hans': initZhHans, 'zh-Hant': initZhHant, en: initEn, ja: initJa };
    document.getElementById('db-edit-body').innerHTML =
      head + bannerBox + lookup +
      row('displayName', '显示名', g.displayName, '列表和页签里显示的名字') +
      row('zhHans', '简体中文名', initZhHans, '官方或常用简体译名（无则留空）') +
      row('zhHant', '繁体中文名', initZhHant, '繁体译名，如港台译名（无则留空）') +
      row('en', '英文名', initEn, '') +
      row('ja', '日文名', initJa, '日文原名（无则留空）') +
      row('aliases', '别名', listJoin(g.aliases), '用顿号或逗号分隔，可以填多个') +
      row('releaseDate', '发售日期', g.releaseDate, '如 2021 或 2021-12-17') +
      row('developers', '开发商', listJoin(g.developers), '') +
      row('publishers', '发行商', listJoin(g.publishers), '') +
      row('genres', '类型', listJoin(g.genres), '如 动作、角色扮演') +
      row('shortDescription', '简介', g.shortDescription, '一两句话介绍', true) +
      bannerManualBox + coverBox + dbMergeBoxHtml(g);
    document.getElementById('db-edit-hint').textContent = '';
    document.getElementById('db-edit-mask').style.display = 'flex';
    // 从 work_name 读当前四语种值：只覆盖用户还没动过的输入框，不打断正在输入的内容。
    var openId = g.id;
    fetch('/api/work/names?id=' + encodeURIComponent(openId))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (dbEditId !== openId || !j || !j.ok || !j.names) return;
        var langs = [['zh-Hans', 'zhHans'], ['zh-Hant', 'zhHant'], ['en', 'en'], ['ja', 'ja']];
        var next = {};
        langs.forEach(function (pair) {
          var lang = pair[0], key = pair[1];
          var el = document.getElementById('db-e-' + key);
          var oldBase = dbEditNames && dbEditNames[lang] != null ? String(dbEditNames[lang]).trim() : '';
          var v = j.names[lang] || '';
          if (el && el.value.trim() === oldBase) el.value = v;
          next[lang] = v;
        });
        dbEditNames = next;
      })
      .catch(function () { /* 读不到就保留统一库里的旧值 */ });
    var searchBtn = document.getElementById('db-edit-search');
    if (searchBtn) searchBtn.addEventListener('click', dbEditLookup);
    var hbBtn = document.getElementById('db-hb-search');
    if (hbBtn) hbBtn.addEventListener('click', dbHbSearch);
    var hbPrev = document.getElementById('db-hb-preview');
    if (hbPrev) hbPrev.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('.db-hb-cancel') : null;
      if (btn) dbHbReset(btn.getAttribute('data-reset'));
    });
    dbCropInit('banner', g);
    dbCropInit('cover', g);
    dbHbLoadCandidates(g);
    dbMergeBind(g);
  }

  /* ===== 手动补封面 / 手补横幅：canvas 裁剪（拖动 + 缩放），预览即导出结果 ===== */
  // 两种图共用同一套裁剪逻辑：封面 240×240→600×600（cover），横幅 460×215→920×430（headerImage）
  var dbCrops = {};
  var DB_CROP_CFG = {
    cover: {
      W: 240, H: 240, outW: 600, outH: 600, field: 'cover', label: '封面',
      canvas: 'db-cup-canvas', file: 'db-cup-file', zoom: 'db-cup-zoom', upload: 'db-cup-upload',
      use: 'db-cup-use', hint: 'db-cup-hint',
      uploadUrl: '/api/library/cover?id=', useUrl: '/api/library/cover/use-current',
      okTxt: '已生效 ✓ 标准数据已自动更新，列表封面已换成这张图。',
      failTxt: '封面已锁定 ✓，但标准数据自动更新失败：',
    },
    banner: {
      W: 460, H: 215, outW: 920, outH: 430, field: 'headerImage', label: '横幅',
      canvas: 'db-bnr-canvas', file: 'db-bnr-file', zoom: 'db-bnr-zoom', upload: 'db-bnr-upload',
      use: 'db-bnr-use', hint: 'db-bnr-hint',
      uploadUrl: '/api/library/banner/upload?id=', useUrl: '/api/library/banner/use-current',
      okTxt: '已生效 ✓ 标准数据已自动更新，网格视图 / 首页大卡片会优先用这张横幅。',
      failTxt: '横幅已锁定 ✓，但标准数据自动更新失败：',
    },
  };

  function dbCropInit(kind, g) {
    var cfg = DB_CROP_CFG[kind];
    if (!cfg) return;
    var canvas = document.getElementById(cfg.canvas);
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var W = cfg.W, H = cfg.H;   // 画布内部坐标；导出按 cfg.outW/outH 等比放大
    var st = { img: null, base: 1, scale: 1, x: 0, y: 0, drag: false, lastX: 0, lastY: 0, g: g, cfg: cfg };
    dbCrops[kind] = st;
    var fileEl = document.getElementById(cfg.file);
    var zoomEl = document.getElementById(cfg.zoom);
    var upEl = document.getElementById(cfg.upload);
    var hint = document.getElementById(cfg.hint);

    function clamp() {
      if (!st.img) return;
      var w = st.img.width * st.base * st.scale, h = st.img.height * st.base * st.scale;
      st.x = Math.min(0, Math.max(W - w, st.x));
      st.y = Math.min(0, Math.max(H - h, st.y));
    }
    function draw(target, k) {
      target.fillStyle = '#dfe5f2';
      target.fillRect(0, 0, W * k, H * k);
      if (!st.img) return;
      target.drawImage(st.img, st.x * k, st.y * k,
        st.img.width * st.base * st.scale * k, st.img.height * st.base * st.scale * k);
    }
    function redraw() { clamp(); draw(ctx, 1); }
    function resetImg(img) {
      st.img = img;
      st.base = Math.max(W / img.width, H / img.height);
      st.scale = 1; st.x = 0; st.y = 0;
      zoomEl.value = '1'; zoomEl.disabled = false; upEl.disabled = false;
      redraw();
    }

    fileEl.addEventListener('change', function () {
      var f = fileEl.files && fileEl.files[0];
      if (!f) return;
      if (!/^image\//.test(f.type)) { hint.textContent = '请选择图片文件。'; return; }
      var url = URL.createObjectURL(f);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resetImg(img);
        hint.textContent = '拖动图片换位置，滚轮或滑杆缩放。';
      };
      img.onerror = function () { URL.revokeObjectURL(url); hint.textContent = '这张图读不出来，换一张试试。'; };
      img.src = url;
    });
    zoomEl.addEventListener('input', function () { st.scale = Number(zoomEl.value) || 1; redraw(); });

    canvas.addEventListener('pointerdown', function (e) {
      if (!st.img) return;
      st.drag = true; st.lastX = e.clientX; st.lastY = e.clientY;
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!st.drag || !st.img) return;
      // CSS 显示尺寸 ≠ 画布内部坐标宽度时，拖动量要换算，否则手感会偏移
      var ratio = W / (canvas.getBoundingClientRect().width || W);
      st.x += (e.clientX - st.lastX) * ratio;
      st.y += (e.clientY - st.lastY) * ratio;
      st.lastX = e.clientX; st.lastY = e.clientY; redraw();
    });
    canvas.addEventListener('pointerup', function () { st.drag = false; });
    canvas.addEventListener('pointercancel', function () { st.drag = false; });
    canvas.addEventListener('wheel', function (e) {
      if (!st.img) return;
      e.preventDefault();
      st.scale = Math.min(4, Math.max(1, st.scale * (e.deltaY > 0 ? 0.92 : 1.08)));
      zoomEl.value = String(st.scale); redraw();
    }, { passive: false });

    upEl.addEventListener('click', function () {
      if (!st.img) return;
      upEl.disabled = true; hint.textContent = '正在上传并重生成标准数据…';
      var out = document.createElement('canvas'); out.width = cfg.outW; out.height = cfg.outH;
      draw(out.getContext('2d'), cfg.outW / W);
      out.toBlob(function (blob) {
        if (!blob) { hint.textContent = '导出图片失败，请重试。'; upEl.disabled = false; return; }
        fetch(cfg.uploadUrl + encodeURIComponent(st.g.id), {
          method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob,
        }).then(function (r) { return r.json(); }).then(function (j) {
          if (!j || !j.ok) {
            hint.textContent = '上传失败：' + ((j && j.error) || '未知错误'); upEl.disabled = false; return;
          }
          dbCropApplied(st.g, cfg, j, hint);
          upEl.disabled = false;
        }).catch(function (e) { hint.textContent = '上传出错：' + e.message; upEl.disabled = false; });
      }, 'image/jpeg', 0.9);
    });

    // 沿用库里现有图：不用重新选图/裁剪，服务端把当前图拷进规范目录并锁住
    var useBtn = document.getElementById(cfg.use);
    if (useBtn) useBtn.addEventListener('click', function () {
      useBtn.disabled = true; hint.textContent = '正在沿用库里现有' + cfg.label + '…';
      fetch(cfg.useUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: st.g.id }),
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.ok) {
          hint.textContent = '沿用失败：' + ((j && j.error) || '未知错误'); useBtn.disabled = false; return;
        }
        dbCropApplied(st.g, cfg, j, hint);
        // 预览也换成这张已锁定的图，让用户看到最终效果
        var val = j[cfg.field];
        if (val) {
          var img = new Image();
          img.onload = function () { resetImg(img); };
          img.src = val + '?t=' + Date.now();
        }
        useBtn.disabled = false;
      }).catch(function (e) { hint.textContent = '沿用出错：' + e.message; useBtn.disabled = false; });
    });
  }

  /** 上传/沿用成功后的统一收尾：内存同步 + 标准数据重绘 + 弹窗预览刷新 + 提示 */
  function dbCropApplied(g, cfg, j, hint) {
    var val = j && j[cfg.field];
    if (!val) { hint.textContent = cfg.label + '已保存，但服务端没有返回图片地址。'; return; }
    g[cfg.field] = val;
    g.overrides = Object.assign({}, g.overrides || {}, { [cfg.field]: true });
    dbPatchStandardField(g, cfg.field, val);
    if (cfg.field === 'cover') {
      var headImg = document.querySelector('#db-edit-body .db-e-head img');
      if (headImg) headImg.src = val;
    }
    if (dbRefreshPreview) dbRefreshPreview(g, cfg.field);
    hint.textContent = (j.standard && j.standard.ok)
      ? cfg.okTxt
      : cfg.failTxt + ((j.standard && j.standard.error) || '未知错误');
  }

  /** 把新值同步进浏览器里已加载的标准数据，并让游戏库页就地重绘（cover / headerImage 共用） */
  function dbPatchStandardField(g, field, value) {
    var keys = {};
    (g.platforms || []).forEach(function (p) { keys[p.platform + ':' + p.externalId] = true; });
    Object.keys(g.platformIds || {}).forEach(function (k) { keys[k + ':' + g.platformIds[k]] = true; });
    (window.GAME_DATA_STANDARD || []).forEach(function (s) {
      var hit = s.id === g.id;
      (s.sources || []).forEach(function (src) { if (keys[src.platform + ':' + src.externalId]) hit = true; });
      if (hit) s[field] = value;
    });
    if (window.StdLibrary && window.StdLibrary.render) window.StdLibrary.render();
  }

  /** 把新封面同步进浏览器里已加载的标准数据，并让游戏库页就地重绘 */
  function dbPatchStandardCover(g, cover) { dbPatchStandardField(g, 'cover', cover); }

  /** 弹窗里的一格当前图预览（横幅 bn / 竖版封面 pt）；带时间戳防换图后命中旧缓存 */
  function hbCurCell(g, kind) {
    var bn = kind === 'banner';
    var field = bn ? 'headerImage' : 'cover';
    var url = g[field];
    var locked = g.overrides && g.overrides[field];
    var title = bn ? '当前横幅' : '当前竖版封面';
    // 手选锁定的格子带「取消」按钮（2026-12-21 用户要求）：恢复手选前的自动图
    var cancelBtn = locked
      ? '<button class="db-hb-cancel" type="button" data-reset="' + field + '" title="取消手选，恢复之前的自动' + (bn ? '横幅' : '封面') + '">取消</button>'
      : '';
    if (url) {
      return '<div class="db-hb-cur ' + (bn ? 'bn' : 'pt') + '" data-cur="' + field + '">' +
        '<img src="' + esc(url) + '?t=' + Date.now() + '" alt="">' +
        '<div class="db-hb-cur-t"><b>' + title + '</b><span>' + (locked ? '手选已锁定' : '自动来源') + '</span>' + cancelBtn + '</div></div>';
    }
    return '<div class="db-hb-cur ' + (bn ? 'bn' : 'pt') + ' empty" data-cur="' + field + '">' +
      '<span class="db-hb-ph">暂无</span>' +
      '<div class="db-hb-cur-t"><b>' + title + '</b><span>' +
      (bn ? '搜索后点一张横幅，或用最下方手补横幅' : '搜索后点一张竖版，或用最下方手补封面') +
      '</span>' + cancelBtn + '</div></div>';
  }

  /** 编辑弹窗里的当前图预览：横幅 + 竖版封面两格并排，选中/手补哪张就更新哪格 */
  function bannerPreviewHtml(g) {
    return hbCurCell(g, 'banner') + hbCurCell(g, 'portrait');
  }

  /** 重绘预览区并让对应那一格闪一下边框（flashField = 'headerImage' | 'cover'），给用户明确反馈 */
  function dbRefreshPreview(g, flashField) {
    var prev = document.getElementById('db-hb-preview');
    if (!prev) return;
    prev.innerHTML = bannerPreviewHtml(g);
    if (!flashField) return;
    var cell = prev.querySelector('.db-hb-cur[data-cur="' + flashField + '"]');
    if (!cell) return;
    cell.classList.add('flash');
    setTimeout(function () { if (cell && cell.classList) cell.classList.remove('flash'); }, 1800);
  }

  /** 封面候选来源展示名 */
  function dbHbSourceLabel(src) {
    if (src === 'sgdb') return 'SteamGridDB';
    if (src === 'epic') return 'Epic';
    if (src === 'youdian') return '游典图鉴';
    return 'Steam';
  }

  /** 渲染候选图两组（搜索新结果 / 保留下来的旧候选共用）；introHtml 为顶部说明 */
  function dbHbRenderList(banners, portraits, introHtml) {
    var resEl = document.getElementById('db-hb-results');
    if (!resEl) return;
    var all = banners.concat(portraits);
    var card = function (it, i, pt) {
      return '<div class="db-hb-card' + (pt ? ' pt' : '') + (it.active ? ' is-current' : '') +
        '" data-i="' + i + '" data-kind="' + (pt ? 'portrait' : 'banner') + '" title="' + esc(it.name || '') + '">' +
        '<img src="' + esc(it.thumb || it.url) + '" alt="">' +
        '<span class="db-hb-tag">' + dbHbSourceLabel(it.source) +
        (it.width && it.height ? ' · ' + it.width + '×' + it.height : '') + '</span>' +
        (it.name ? '<span class="db-hb-name">' + esc(it.name) + '</span>' : '') +
        '</div>';
    };
    var html = '';
    if (introHtml) html += '<div class="db-add-hint" style="margin:0 0 4px">' + introHtml + '</div>';
    if (banners.length) {
      html += '<div class="db-hb-sec">横幅 · 网格视图<span>' + banners.length + ' 张 · 写 headerImage</span></div>' +
        '<div class="db-hb-grid">' + banners.map(function (it, i) { return card(it, i, false); }).join('') + '</div>';
    }
    if (portraits.length) {
      html += '<div class="db-hb-sec">竖版封面 · 列表视图<span>' + portraits.length + ' 张 · 写 cover</span></div>' +
        '<div class="db-hb-grid pt">' + portraits.map(function (it, i) { return card(it, banners.length + i, true); }).join('') + '</div>';
    }
    resEl.innerHTML = html;
    [].forEach.call(resEl.querySelectorAll('.db-hb-card'), function (el) {
      el.addEventListener('click', function () { dbHbApply(all[Number(el.getAttribute('data-i'))], el); });
    });
  }

  /** 打开编辑弹窗时：拉取上次搜索保留下来的候选（有就展示，可直接点选；不自动发起新搜索） */
  function dbHbLoadCandidates(g) {
    if (!g || !g.id) return;
    var openId = g.id;
    fetch('/api/library/banner/candidates?id=' + encodeURIComponent(openId))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (dbEditId !== openId || !j || !j.ok) return;
        var banners = j.banners || [];
        var portraits = j.portraits || [];
        if (!banners.length && !portraits.length) return;
        var resEl = document.getElementById('db-hb-results');
        if (!resEl || resEl.innerHTML.trim()) return;   // 用户已经搜索出结果就不覆盖
        dbHbRenderList(banners, portraits, '已保留上次搜索的候选（' + banners.length + ' 张横幅 + ' + portraits.length + ' 张竖版封面），点一张即下载生效：');
        var hint = document.getElementById('db-hb-hint');
        if (hint && !hint.textContent) hint.textContent = '下面是之前搜索保留下来的候选图，可直接点选；想重新找就点「搜索封面」。';
      })
      .catch(function () { /* 读不到已保留候选不影响手搜 */ });
  }

  // ---- 游典点选补空字段（2026-12-24）----
  // 用英文名搜老游戏时，游典结果列表是中文标题（如 The King of Fighters 2002 → 拳皇2002），
  // 点选后详情页还带原名、开发商、发行商、类型、简介。所有值只填进草稿表单的空白字段，
  // 不覆盖已有内容、不保存、不发保存请求、不锁字段；用户核对后自己点弹窗里的「保存」才落库。
  // 记录本次点选填入的内容（关弹窗 / 打开另一个作品时清空），用户手改过对应输入框后该条提示自动失效。
  var dbYdDraft = null;

  /** 是否已有真中文（有汉字即算；纯英文 / 纯假名属于「假中文名」，允许被覆盖） */
  function dbYdHasHan(s) { return /[\u4e00-\u9fff]/.test(String(s || '')); }

  /** 游典补字段的提示尾巴（#db-hb-hint 用）；只统计用户尚未改动的值，没补过返回空串 */
  function dbYdDraftNote() {
    var d = dbYdDraft;
    if (!d) return '';
    var parts = [];
    var zhFilled = false;
    if (d.zh != null) {
      var zhEl = document.getElementById('db-e-zhHans');
      if (zhEl && String(zhEl.value || '').trim() === d.zh) {
        parts.push('已填入中文名：' + d.zh);
        zhFilled = true;
      }
    } else if (d.zhSkipped) {
      parts.push('中文名已有内容（保留不覆盖；要换请自己改「简体中文名」）');
    }
    var filled = [];
    (d.fields || []).forEach(function (f) {
      var el = document.getElementById('db-e-' + f.key);
      if (el && String(el.value || '').trim() === f.val) filled.push(f.label);
    });
    if (filled.length) parts.push('已补空字段：' + filled.join('、'));
    if (!parts.length) return '';
    return parts.join('；') + '（未保存，核对后点下方「保存」' +
      (zhFilled ? '；中文名为游典 AI 译名，请核对' : '') + '）';
  }

  /**
   * 点选游典结果时补「简体中文名」草稿（只填表单，不保存）。
   * @param {string} title 游典条目标题（it.title）
   * @return {string} 拼在 #db-hb-hint 后面的提示文案；没补也没必要时返回空串
   */
  function dbYdFillZhHans(title) {
    dbYdDraft = { zh: null, zhSkipped: false, fields: [] };
    var t = String(title == null ? '' : title).trim();
    var zhEl = document.getElementById('db-e-zhHans');
    var zhHantEl = document.getElementById('db-e-zhHant');
    if (!zhEl || !t) return '';                       // 弹窗没开 / 标题空：什么都不做
    if (/[\u3040-\u30ff]/.test(t)) return '';         // 含假名的日文标题不当中文名
    if (!dbYdHasHan(t)) return '';                    // 纯英文 / 数字标题：中文栏填不进东西
    var zhHantVal = zhHantEl ? String(zhHantEl.value || '') : '';
    if (dbYdHasHan(zhEl.value) || dbYdHasHan(zhHantVal)) {
      // 简 / 繁任一已有真中文：保留不覆盖（用户自己填的优先）
      dbYdDraft.zhSkipped = true;
      return '中文名已有内容（保留不覆盖；要换请自己改「简体中文名」）';
    }
    zhEl.value = t;
    dbYdDraft.zh = t;
    return dbYdDraftNote();
  }

  /**
   * 游典详情返回后把可收集的资料补进空字段（只填空栏，不覆盖）。
   * 原名按语种进英文名 / 日文名（含汉字但无假名的原名不猜，避免误填）；
   * 「发行年份」只有年、「厂商」是平台硬件商，都不入库；别名 / 发售日 / 显示名不动。
   */
  function dbYdFillInfo(item) {
    if (!dbYdDraft) dbYdDraft = { zh: null, zhSkipped: false, fields: [] };
    var it = item || {};
    // 搜索列表标题不是中文时，用详情页 <h1> 兜底补一次中文名（仍只填空/假中文名）
    if (dbYdDraft.zh == null && !dbYdDraft.zhSkipped && it.title) {
      var t0 = String(it.title).trim();
      var zhEl0 = document.getElementById('db-e-zhHans');
      var zhHantEl0 = document.getElementById('db-e-zhHant');
      if (dbYdHasHan(t0) && !/[\u3040-\u30ff]/.test(t0) && zhEl0 &&
          !dbYdHasHan(zhEl0.value) && !(zhHantEl0 && dbYdHasHan(zhHantEl0.value))) {
        zhEl0.value = t0;
        dbYdDraft.zh = t0;
      }
    }
    var f = it.fields || {};
    var plan = [];
    var orig = String(it.originalTitle || '').trim();
    if (orig) {
      if (/[\u3040-\u30ff]/.test(orig)) plan.push(['ja', '日文名', orig]);
      else if (/[A-Za-z]/.test(orig) && !dbYdHasHan(orig)) plan.push(['en', '英文名', orig]);
    }
    if (f['开发商']) plan.push(['developers', '开发商', f['开发商']]);
    if (f['发行商']) plan.push(['publishers', '发行商', f['发行商']]);
    if (f['类型']) plan.push(['genres', '类型', f['类型']]);
    if (it.description) plan.push(['shortDescription', '简介', it.description]);
    plan.forEach(function (p) {
      var el = document.getElementById('db-e-' + p[0]);
      if (!el || String(el.value || '').trim()) return;   // 只填空栏
      el.value = p[2];
      dbYdDraft.fields.push({ key: p[0], label: p[1], val: p[2] });
    });
    return dbYdDraftNote();
  }

  /** 游典图鉴两步取图：搜名字 → 用户点选具体游戏 → 取封面/横幅候选（只按需请求，自动缓存） */
  function dbYdSearch(q, resEl, hint, btn) {
    hint.textContent = '正在游典图鉴搜索「' + q + '」…（只按需请求这一次，结果缓存 1 小时）';
    resEl.innerHTML = '';
    if (btn) btn.disabled = true;
    fetch('/api/youdian/search?q=' + encodeURIComponent(q))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (btn) btn.disabled = false;
        if (!j || !j.ok) {
          hint.textContent = '游典图鉴搜索失败：' + ((j && j.error) || '未知错误');
          return;
        }
        var items = j.items || [];
        if (!items.length) {
          hint.textContent = '游典图鉴没搜到「' + q + '」。它只收老游戏（开源掌机 / 怀旧平台），新游戏请用 Steam / SteamGridDB。';
          return;
        }
        var cachedFlag = !!j.cached;
        function showResults() {
          hint.textContent = '游典图鉴找到 ' + items.length + ' 款（' + (cachedFlag ? '来自缓存' : '刚查询') + '），点选你要的那一款再取封面 / 横幅：';
          resEl.innerHTML = '<div class="db-yd-list">' + items.map(function (it, i) {
            return '<div class="db-yd-item" data-i="' + i + '">' +
              (it.thumb ? '<img class="db-yd-thumb" src="' + esc(it.thumb) + '" alt="" loading="lazy">' : '<div class="db-yd-thumb"></div>') +
              '<div class="db-yd-info"><div class="db-yd-title">' + esc(it.title || ('#' + it.id)) + '</div>' +
              '<div class="db-yd-plat">' + esc(it.platform || '未知平台') + ' · ID ' + esc(it.id) + '</div></div>' +
              '<span class="db-yd-pick">选这款 →</span></div>';
          }).join('') + '</div>';
          [].forEach.call(resEl.querySelectorAll('.db-yd-item'), function (el) {
            el.addEventListener('click', function () {
              var it = items[Number(el.getAttribute('data-i'))];
              if (it) pick(it);
            });
          });
        }
        function pick(it) {
          // 2026-12-24：一开始就用游典标题补「简体中文名」草稿（不依赖下面详情请求的成败），
          // 详情拿到后再补原名 / 开发商 / 发行商 / 类型 / 简介等空字段；
          // 每个分支的提示都动态带上这条说明，避免被详情提示覆盖后用户不知道已填了什么。
          dbYdFillZhHans(it && it.title);
          var tail = function () { var n = dbYdDraftNote(); return n ? '　' + n : ''; };
          hint.textContent = '正在读取游典图鉴《' + it.title + '》的封面和横幅…' + tail();
          if (btn) btn.disabled = true;
          resEl.innerHTML = '';
          fetch('/api/youdian/game?id=' + encodeURIComponent(it.id) + '&entryId=' + encodeURIComponent(dbEditId || ''))
            .then(function (r) { return r.json(); })
            .then(function (g) {
              if (btn) btn.disabled = false;
              if (!g || !g.ok) {
                hint.textContent = '游典图鉴详情读取失败：' + ((g && g.error) || '未知错误') + tail();
                resEl.innerHTML = '<button type="button" class="src-btn" id="db-yd-back">← 重新选游戏</button>';
                var bkErr = document.getElementById('db-yd-back');
                if (bkErr) bkErr.onclick = showResults;
                return;
              }
              var banners = g.banners || [];
              var portraits = g.portraits || [];
              var titleTxt = (g.item && g.item.title) || it.title;
              dbYdFillInfo(g.item);   // 即使详情页没有图片，资料也已补进空字段
              if (!banners.length && !portraits.length) {
                hint.textContent = '《' + titleTxt + '》详情页里没有找到封面或横幅（可能未收录图片），可以点「重新选游戏」换一款。' + tail();
                resEl.innerHTML = '<button type="button" class="src-btn" id="db-yd-back">← 重新选游戏</button>';
                var bk0 = document.getElementById('db-yd-back');
                if (bk0) bk0.onclick = showResults;
                return;
              }
              hint.textContent = '来自游典图鉴《' + titleTxt + '》：' + banners.length + ' 张横幅 + ' + portraits.length + ' 张竖版封面' +
                (g.cached ? '（详情缓存）' : '') + '，点一张即下载并生效：' + tail();
              dbHbRenderList(banners, portraits, '<button type="button" class="src-btn" id="db-yd-back">← 重新选游戏</button> 来源：游典图鉴《' + esc(titleTxt) + '》');
              var bk = document.getElementById('db-yd-back');
              if (bk) bk.onclick = showResults;
            })
            .catch(function (e) {
              if (btn) btn.disabled = false;
              hint.textContent = '游典图鉴详情出错：' + e.message + tail();
            });
        }
        showResults();
      })
      .catch(function (e) { if (btn) btn.disabled = false; hint.textContent = '游典图鉴搜索出错：' + e.message; });
  }

  /** 编辑弹窗里搜索封面：一次请求同时拿到横幅组与竖版组（/api/library/banner/search 默认 kind=both） */
  function dbHbSearch() {
    var q = String((document.getElementById('db-hb-q') || {}).value || '').trim();
    var src = String((document.getElementById('db-hb-source') || {}).value || 'sgdb');
    var resEl = document.getElementById('db-hb-results');
    var hint = document.getElementById('db-hb-hint');
    var btn = document.getElementById('db-hb-search');
    if (!q) { hint.textContent = '先输入游戏名。'; return; }
    if (src === 'youdian') { dbYdSearch(q, resEl, hint, btn); return; }
    hint.textContent = '正在搜索「' + q + '」的封面（横幅 + 竖版，Steam + SteamGridDB，最长约 30 秒）…';
    if (btn) btn.disabled = true;
    fetch('/api/library/banner/search?q=' + encodeURIComponent(q) +
      '&id=' + encodeURIComponent(dbEditId || '') + '&source=' + encodeURIComponent(src))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (btn) btn.disabled = false;
        if (!j || !j.ok) { hint.textContent = '搜索失败：' + ((j && j.error) || '未知错误'); return; }
        var banners = j.banners || [];
        var portraits = j.portraits || [];
        if (!banners.length && !portraits.length) {
          resEl.innerHTML = '';
          hint.textContent = '没搜到封面' +
            (src !== 'steam' && j.sgdbConfigured === false ? '（SteamGridDB 还没配 key，可在导入页填上）' : '') +
            '。可换来源再试，或用最下方的手动补封面 / 手补横幅。';
          return;
        }
        var tags = [];
        if (j.steamCount) tags.push('Steam ' + j.steamCount);
        if (j.sgdbCount) tags.push('SteamGridDB ' + j.sgdbCount);
        hint.textContent = '找到 ' + banners.length + ' 张横幅 + ' + portraits.length + ' 张竖版封面（' + tags.join(' + ') + '）' +
          (j.saved ? '；候选已保留，下次打开可直接点' : '；按名字搜到的结果只供本次点选，点选后才入库') +
          '，点一张即下载并生效：';
        dbHbRenderList(banners, portraits, '');
      })
      .catch(function (e) { if (btn) btn.disabled = false; hint.textContent = '搜索出错：' + e.message; });
  }

  /** 取消手选：服务端恢复手选前的自动图（没备份则清空）→ 同步弹窗预览、标准库与提示 */
  function dbHbReset(field) {
    var g = dbGetGame(dbEditId);
    var hint = document.getElementById('db-hb-hint');
    if (!g || !field) return;
    var label = field === 'headerImage' ? '横幅' : '封面';
    hint.textContent = '正在取消手选' + label + '…';
    fetch('/api/library/banner/reset', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: g.id, field: field }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) { hint.textContent = '取消手选失败：' + ((j && j.error) || '未知错误'); return; }
      var val = j.value || null;
      g[field] = val;
      g.overrides = Object.assign({}, g.overrides || {});
      delete g.overrides[field];
      if (g.meta && g.meta.prevImages) delete g.meta.prevImages[field];
      dbPatchStandardField(g, field, val);
      if (field === 'cover') {
        var head = document.querySelector('#db-edit-body .db-e-head');
        if (head) {
          var img = head.querySelector('img');
          if (val) {
            if (img) img.src = val + '?t=' + Date.now();
            else {
              var ph = head.querySelector('.db-e-cover');
              if (ph) ph.outerHTML = '<img src="' + esc(val) + '?t=' + Date.now() + '" alt="">';
            }
          } else if (img) img.outerHTML = '<div class="db-e-cover"></div>';
        }
      }
      dbRefreshPreview(g, field);
      // 取消手选后，候选区里同组的「当前选中」标记去掉
      [].forEach.call(document.querySelectorAll('#db-hb-results .db-hb-card'), function (c) {
        if (c.getAttribute('data-kind') === (field === 'cover' ? 'portrait' : 'banner')) c.classList.remove('is-current');
      });
      hint.textContent = val
        ? '已取消手选：' + label + '恢复为之前的自动图。'
        : '已取消手选：' + label + '已清空（可重新搜索选图，或等自动补图）。';
    }).catch(function (e) { hint.textContent = '取消手选出错：' + e.message; });
  }

  /** 选中一张封面：服务端下载落盘 → 横幅写 headerImage / 方形写 cover（手选锁）→ 同步标准库 */
  function dbHbApply(it, el) {
    var g = dbGetGame(dbEditId);
    var hint = document.getElementById('db-hb-hint');
    if (!g) return;
    var kind = it.kind === 'portrait' ? 'portrait' : 'banner';
    var kindName = kind === 'portrait' ? '竖版封面' : '横幅';
    var srcName = dbHbSourceLabel(it.source);
    hint.textContent = '正在下载并应用' + kindName + '…';
    if (el) el.classList.add('active');
    fetch('/api/library/banner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: g.id, url: it.url, kind: kind }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (el) el.classList.remove('active');
      if (!j || !j.ok) { hint.textContent = '应用失败：' + ((j && j.error) || '未知错误'); return; }
      var okTxt = (j.standard && j.standard.ok)
        ? '已生效 ✓ ' + kindName + '已保存（' + srcName + '），' + (kind === 'portrait' ? '列表视图 / 弹窗头部的封面已换成这张（列表按方形裁切显示）。' : '网格视图 / 首页大卡片会优先用这张横幅。')
        : kindName + '已锁定 ✓，但标准数据同步失败：' + ((j.standard && j.standard.error) || '未知错误');
      if (j.field === 'cover') {
        g.cover = j.value;
        g.overrides = Object.assign({}, g.overrides || {}, { cover: true });
        dbPatchStandardCover(g, j.value);
        var hImg = document.querySelector('#db-edit-body .db-e-head img');
        if (hImg) hImg.src = j.value + '?t=' + Date.now();
        dbRefreshPreview(g, 'cover');
      } else {
        g.headerImage = j.value;
        g.overrides = Object.assign({}, g.overrides || {}, { headerImage: true });
        dbPatchStandardField(g, 'headerImage', j.value);
        dbRefreshPreview(g, 'headerImage');
      }
      // 候选区标出当前选中那张（同组其它取消）
      [].forEach.call(document.querySelectorAll('#db-hb-results .db-hb-card'), function (c) {
        if (c.getAttribute('data-kind') === kind) c.classList.remove('is-current');
      });
      if (el) el.classList.add('is-current');
      // 游典点选时可能已补了名称 / 资料草稿：别让「已生效」这句把「未保存」的说明吃掉
      var ydDraftTail = dbYdDraftNote();
      hint.textContent = okTxt + (ydDraftTail ? '　' + ydDraftTail : '');
    }).catch(function (e) { if (el) el.classList.remove('active'); hint.textContent = '应用出错：' + e.message; });
  }

  /** 编辑弹窗里的联网查询：复用 /api/library/search（Steam 优先、Bangumi 兜底） */
  function dbEditLookup() {
    var q = String((document.getElementById('db-edit-q') || {}).value || '').trim();
    var src = String((document.getElementById('db-edit-source') || {}).value || 'auto');
    var resEl = document.getElementById('db-edit-results');
    var hint = document.getElementById('db-edit-search-hint');
    if (!q) { hint.textContent = '先输入游戏名。'; return; }
    hint.textContent = '正在搜索「' + q + '」…（最长约 40 秒）';
    resEl.innerHTML = '';
    fetch('/api/library/search?q=' + encodeURIComponent(q) + '&source=' + encodeURIComponent(src))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) { hint.textContent = '查询失败：' + (j.error || '未知错误'); return; }
        var items = j.items || [];
        if (!items.length) {
          hint.textContent = '没搜到（Steam 和 Bangumi 都没有）。可切换数据源再试，或直接在下方手填。';
          return;
        }
        var srcLabel = j.source === 'bangumi' ? 'Bangumi' : 'Steam';
        hint.textContent = '找到 ' + items.length + ' 条（来自 ' + srcLabel + '），点一条把资料填进下方：';
        resEl.innerHTML = items.map(function (it, i) {
          var isBgm = it.source === 'bangumi';
          var sub = isBgm
            ? [it.releaseDate ? String(it.releaseDate).slice(0, 10) : '', (it.nameOriginal || it.nameEn) && (it.nameOriginal || it.nameEn) !== it.nameZh ? (it.nameOriginal || it.nameEn) : '']
            : [it.releaseDate ? String(it.releaseDate).slice(0, 4) : '', (it.developers || [])[0] || ''];
          return '<div class="db-res" data-i="' + i + '">' +
            (it.cover ? '<img src="' + esc(it.cover) + '" alt="">' : '<div style="width:92px"></div>') +
            '<div class="r-main"><div class="r-name">' + esc(it.nameZh || it.nameEn) +
            (it.nameZh && it.nameEn && it.nameZh !== it.nameEn ? ' <span style="opacity:.6;font-weight:400">' + esc(it.nameEn) + '</span>' : '') +
            (isBgm ? '<span style="margin-left:6px;font-size:12px;font-weight:400;opacity:.85">Bangumi</span>' : '') +
            '</div><div class="r-sub">' + esc(sub.filter(Boolean).join(' · ')) + '</div></div></div>';
        }).join('');
        [].forEach.call(resEl.querySelectorAll('.db-res'), function (el) {
          el.addEventListener('click', function () { dbEditApplyCandidate(items[Number(el.getAttribute('data-i'))]); });
        });
      })
      .catch(function (e) { hint.textContent = '查询出错：' + e.message; });
  }

  /** 把查询结果填进编辑表单：只填空字段与「假中文名」，已有真值不覆盖 */
  function dbEditApplyCandidate(it) {
    if (!it) return;
    var hint = document.getElementById('db-edit-search-hint');
    // Bangumi 搜索结果只有名字/封面：点选后先取详情（/v0/subjects/<id>），补多语种名、别名、发售日、厂商、类型、简介
    if (it.source === 'bangumi' && it.bgmId && !it.names && !it._detailLoaded) {
      if (hint) hint.textContent = '正在读取 Bangumi 详情（多语种名、别名、发售日、厂商、类型、简介）…';
      fetch('/api/bangumi/subject?id=' + encodeURIComponent(it.bgmId))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (j && j.ok && j.item) {
            dbEditApplyCandidate(Object.assign({}, it, j.item, { _detailLoaded: true }));
          } else {
            dbEditApplyCandidate(Object.assign({}, it, { _detailLoaded: true }));
          }
        })
        .catch(function () {
          dbEditApplyCandidate(Object.assign({}, it, { _detailLoaded: true }));
        });
      return;
    }
    var hasCJK = function (s) { return /[\u4e00-\u9fff\u3040-\u30ff]/.test(String(s || '')); };
    var setVal = function (key, value) {
      var el = document.getElementById('db-e-' + key);
      if (el && value) el.value = String(value);
    };
    var filled = [];
    var names = it.names || {};
    // 兜底：Bangumi 详情没取到时，只用搜索给的 nameZh / 原名（按假名/拉丁简单区分，不把日文原文误塞英文栏）
    if (!it.names && it.source === 'bangumi') {
      if (it.nameZh) names['zh-Hans'] = it.nameZh;
      var orig = it.nameOriginal || it.nameEn || '';
      if (orig) {
        if (/[\u3040-\u30ff]/.test(orig)) names.ja = orig;
        else if (/[A-Za-z]/.test(orig) && !/[\u4e00-\u9fff]/.test(orig)) names.en = orig;
      }
    }
    var zhEl = document.getElementById('db-e-zhHans');
    var zhHantEl = document.getElementById('db-e-zhHant');
    var enEl = document.getElementById('db-e-en');
    var jaEl = document.getElementById('db-e-ja');
    // 历史上 Bangumi 把日文原名填进了「英文名」栏：若英文栏含假名/汉字且日文栏空，先移正
    if (enEl && jaEl && !jaEl.value && enEl.value && hasCJK(enEl.value)) {
      jaEl.value = enEl.value; enEl.value = '';
      filled.push('日文名（从英文名栏移正）');
    }
    if (zhEl && names['zh-Hans'] && hasCJK(names['zh-Hans']) && !hasCJK(zhEl.value)) {
      zhEl.value = names['zh-Hans']; filled.push('简体中文名');
    }
    if (zhHantEl && names['zh-Hant'] && hasCJK(names['zh-Hant']) && !hasCJK(zhHantEl.value)) {
      zhHantEl.value = names['zh-Hant']; filled.push('繁体中文名');
    }
    if (jaEl && names.ja && !jaEl.value) { jaEl.value = names.ja; filled.push('日文名'); }
    if (enEl && names.en && !enEl.value) { enEl.value = names.en; filled.push('英文名'); }
    if (!document.getElementById('db-e-aliases').value && (it.aliases || []).length) {
      setVal('aliases', it.aliases.join('、')); filled.push('别名');
    }
    if (!document.getElementById('db-e-releaseDate').value && it.releaseDate) {
      setVal('releaseDate', String(it.releaseDate).slice(0, 10)); filled.push('发售日');
    }
    if (!document.getElementById('db-e-developers').value && (it.developers || []).length) {
      setVal('developers', it.developers.join('、')); filled.push('开发商');
    }
    if (!document.getElementById('db-e-publishers').value && (it.publishers || []).length) {
      setVal('publishers', it.publishers.join('、')); filled.push('发行商');
    }
    if (!document.getElementById('db-e-genres').value && (it.genres || []).length) {
      setVal('genres', it.genres.join('、')); filled.push('类型');
    }
    if (!document.getElementById('db-e-shortDescription').value && (it.shortDescription || it.summary)) {
      setVal('shortDescription', it.shortDescription || it.summary); filled.push('简介');
    }
    if (hint) hint.textContent = filled.length
      ? '已填入：' + filled.join('、') + '。请核对下方内容，确认后点「保存」。'
      : '这条没有可补的空字段（已有资料都保留了）。';
  }

  /* ===== 合并重复作品（2026-12-24）：手工确认，支持「把别人并进来 / 把自己并出去」+ 撤销 ===== */
  var dbMergeNotice = null;     // { rootId, undoId, text } 本次弹窗里要显示的合并/撤销提示
  var dbMergeOriginId = null;   // 本次打开弹窗时最初的作品 id（合并后被换成别的作品时，撤销回到原作品）
  var dbMergeState = null;
  var DB_MERGE_LANGS = [['zh-Hans', '简体'], ['zh-Hant', '繁体'], ['en', '英文'], ['ja', '日文']];

  function dbMergeMinText(mins) {
    var n = Number(mins || 0);
    if (!n) return '0 分钟';
    var h = Math.floor(n / 60), m = Math.round(n % 60);
    return (h ? h + ' 小时' + (m ? ' ' + m + ' 分钟' : '') : m + ' 分钟');
  }

  function dbMergeNamesHtml(names) {
    var html = DB_MERGE_LANGS.filter(function (p) { return names && names[p[0]]; }).map(function (p) {
      return '<div class="db-merge-n"><span>' + p[1] + '</span>' + esc(names[p[0]]) + '</div>';
    }).join('');
    return html || '<div class="db-merge-n db-merge-dim"><span>名称</span>（没有分语种名称）</div>';
  }

  function dbMergeNamesText(names) {
    var parts = DB_MERGE_LANGS.filter(function (p) { return names && names[p[0]]; }).map(function (p) {
      return p[1] + ' ' + names[p[0]];
    });
    return parts.length ? parts.join(' / ') : '（无）';
  }

  /** 搜索/预览卡片里一行显示所有已填语种名（不含与展示名相同的那条也可，用于结果列表补充）。 */
  function dbMergeNamesInline(names, skip) {
    return DB_MERGE_LANGS.filter(function (p) {
      return names && names[p[0]] && names[p[0]] !== skip;
    }).map(function (p) {
      return p[1] + '：' + names[p[0]];
    }).join(' · ');
  }

  function dbMergeCardHtml(s, cls, badge) {
    var cover = s.cover
      ? '<img class="db-merge-cover" src="' + esc(s.cover) + '" alt="">'
      : '<div class="db-merge-cover"></div>';
    var platCount = {};
    (s.games || []).forEach(function (gm) {
      var pn = dbPlatName(gm.platform);
      if (!platCount[pn]) platCount[pn] = { n: 0, titles: [] };
      platCount[pn].n += 1;
      if (gm.title) platCount[pn].titles.push(gm.title);
    });
    var plats = Object.keys(platCount).map(function (pn) {
      var pc = platCount[pn];
      return '<span class="db-tag" title="' + esc(pc.titles.join(' / ')) + '">' + esc(pn) + (pc.n > 1 ? ' ×' + pc.n : '') + '</span>';
    }).join('') || '<span class="db-tag warn">没有平台记录</span>';
    var bits = [];
    if (s.releaseDate) bits.push('发售 ' + s.releaseDate);
    if ((s.developers || []).length) bits.push('开发 ' + s.developers.slice(0, 2).join('、'));
    if ((s.publishers || []).length) bits.push('发行 ' + s.publishers.slice(0, 2).join('、'));
    if ((s.genres || []).length) bits.push('类型 ' + s.genres.slice(0, 4).join('、'));
    var stats = s.gameCount + ' 条平台记录 · 总时长 ' + dbMergeMinText(s.totalMinutes);
    if (s.screenshotCount) stats += ' · 玩家回忆 ' + s.screenshotCount + ' 张';
    if (s.reviewCount) stats += ' · 评论 ' + s.reviewCount + ' 篇';
    var alias = (s.aliases || []).length
      ? '<div class="db-merge-meta db-merge-dim">别名 ' + s.aliases.length + ' 个：' + esc(s.aliases.slice(0, 5).join('、')) + (s.aliases.length > 5 ? ' …' : '') + '</div>'
      : '';
    return '<div class="db-merge-card' + (cls ? ' ' + cls : '') + '">' +
      (badge ? '<div class="db-merge-badge">' + badge + '</div>' : '') +
      '<div class="db-merge-card-top">' + cover +
        '<div class="db-merge-card-info">' +
          '<div class="db-merge-nm">' + esc(s.displayName || s.id) + '</div>' +
          '<div class="db-merge-plats">' + plats + '</div>' +
          dbMergeNamesHtml(s.names) +
        '</div>' +
      '</div>' +
      '<div class="db-merge-meta">' + (bits.length ? esc(bits.join(' · ')) : '<span class="db-merge-dim">无发售日 / 厂商 / 类型</span>') + '</div>' +
      '<div class="db-merge-meta">' + esc(stats) + '</div>' + alias +
    '</div>';
  }

  function dbMergeBoxHtml(g) {
    var notice = (dbMergeNotice && dbMergeNotice.rootId === g.id)
      ? '<div class="db-merge-notice" id="db-merge-notice">' + esc(dbMergeNotice.text) +
        (dbMergeNotice.undoId ? ' <button type="button" class="src-btn" id="db-merge-undo">撤销这次合并</button>' : '') + '</div>'
      : '';
    return '<div class="db-merge" id="db-merge">' +
      '<div class="db-merge-title">合并重复作品</div>' +
      '<div class="db-add-hint" style="margin:0 0 8px">同一款游戏在库里出现了两条（比如 Epic 一条中文名、Xbox 一条英文名），可以在这里手动合并成一条。<b>只合并本编辑弹窗里的公共资料</b>（名称、别名、发售日、开发商、发行商、类型、简介、封面/横幅）；各平台自己的记录（游玩时长、游玩平台、成就、游玩记录、玩家回忆、评论）<b>原样留在各自的平台条目下</b>，不改也不丢。</div>' +
      notice +
      '<div class="db-merge-dir">' +
        '<label><input type="radio" name="db-merge-dir" value="into" checked> 把别的作品合并到当前作品（保留当前作品）</label>' +
        '<label><input type="radio" name="db-merge-dir" value="out"> 把当前作品合并到别的作品（保留对方）</label>' +
      '</div>' +
      '<div class="db-merge-row">' +
        '<input id="db-merge-q" class="db-input" placeholder="搜作品名 / 别名 / 平台 ID（中、英、日文都行）" autocomplete="off">' +
        '<button class="src-btn" id="db-merge-go" type="button">搜索</button>' +
      '</div>' +
      '<div class="db-add-hint" id="db-merge-hint" style="margin:4px 0"></div>' +
      '<div class="db-merge-results" id="db-merge-results"></div>' +
      '<div id="db-merge-preview"></div>' +
    '</div>';
  }

  /** 合并/撤销成功后统一刷新：重新读库 + 重拉标准数据 + 重绘数据库列表，并重新打开指定作品。 */
  function dbReloadAfterMerge(openId, keepOrigin) {
    DB = null;
    return Promise.all([dbLoad(true), reloadStandardData()]).then(function () {
      refreshData();
      if (currentPage === 'library') renderLibrary();
      if (currentPage === 'career') renderCareer();
      renderDatabase();
      var root = dbGetGame(openId);
      if (root) dbOpenEdit(root, { keepOrigin: keepOrigin });
      else dbCloseEdit();
    });
  }

  function dbMergeConfirm(state, btn) {
    var p = state.preview;
    if (!p || state.busy) return;
    state.busy = true;
    if (btn) btn.disabled = true;
    state.hintEl.textContent = '正在合并…';
    fetch('/api/work/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ into: p.into.id, from: p.from.id }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '合并失败');
      dbMergeNotice = {
        rootId: j.rootId,
        undoId: j.logId,
        text: '已把「' + p.from.displayName + '」并入「' + p.into.displayName + '」（' + (j.gamesMoved || 0) + ' 条平台记录原样保留；公共资料合并：名称 ' + (j.names || 0) + ' 条、封面 ' + (j.covers || 0) + ' 张）。',
      };
      return dbReloadAfterMerge(j.rootId, true);
    }).catch(function (e) {
      state.busy = false;
      if (btn) btn.disabled = false;
      state.hintEl.textContent = '合并失败：' + ((e && e.message) || e);
    });
  }

  function dbMergeUndo(state, btn) {
    var n = dbMergeNotice;
    if (!n || !n.undoId) return;
    if (!window.confirm('撤销这次合并？两条作品会恢复到合并前的状态；合并后对它们做的其它修改可能丢失。')) return;
    if (btn) btn.disabled = true;
    if (state && state.hintEl) state.hintEl.textContent = '正在撤销…';
    fetch('/api/work/merge/undo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: n.undoId }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '撤销失败');
      var restoredId = (j.restoredIds && j.restoredIds[0]) || '';
      var openId = (dbMergeOriginId && (dbMergeOriginId === restoredId || dbMergeOriginId === j.rootId))
        ? dbMergeOriginId : (restoredId || j.rootId);
      dbMergeNotice = { rootId: openId, undoId: 0, text: '已撤销合并，两条作品已恢复。' };
      return dbReloadAfterMerge(openId, true);
    }).catch(function (e) {
      if (btn) btn.disabled = false;
      if (state && state.hintEl) state.hintEl.textContent = '撤销失败：' + ((e && e.message) || e);
    });
  }

  function dbMergeShowPreview(state, cand) {
    var g = state.g;
    var into = state.dir === 'into' ? g.id : cand.id;
    var from = state.dir === 'into' ? cand.id : g.id;
    state.candidate = cand;
    state.preview = null;
    state.hintEl.textContent = '正在生成合并预览…';
    state.previewEl.innerHTML = '';
    fetch('/api/work/merge/preview?into=' + encodeURIComponent(into) + '&from=' + encodeURIComponent(from))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (dbMergeState !== state) return;
        if (!j || !j.ok) { state.hintEl.textContent = '预览失败：' + ((j && j.error) || '未知错误'); return; }
        state.preview = j;
        state.hintEl.textContent = '';
        var r = j.result || {};
        var addedTitles = (r.addedNames || []).filter(function (x) { return x.kind === 'title'; }).map(function (x) { return x.name; });
        var addedAlias = (r.addedNames || []).length - addedTitles.length;
        var mergedPlats = (r.games || []).map(function (gm) {
          return dbPlatName(gm.platform) + '：' + (gm.title || gm.externalId) + (gm.totalMinutes ? '（' + dbMergeMinText(gm.totalMinutes) + '）' : '');
        });
        var other = [
          r.releaseDate ? '发售日 ' + r.releaseDate : '',
          (r.developers || []).length ? '开发商 ' + r.developers.join('、') : '',
          (r.publishers || []).length ? '发行商 ' + r.publishers.join('、') : '',
          (r.genres || []).length ? '类型 ' + r.genres.join('、') : '',
        ].filter(Boolean).join(' · ') || '（两边都没有）';
        var conflicts = (r.overrideConflicts || []).map(function (c) {
          return '<li class="db-merge-warn">手改字段「' + esc(c.field) + '」两边都有且不同：保留主作品的值，丢弃被并入作品的值。</li>';
        }).join('');
        state.previewEl.innerHTML =
          '<div class="db-merge-prev">' +
            '<div class="db-merge-prev-title">合并预览</div>' +
            '<div class="db-merge-compare">' +
              dbMergeCardHtml(j.into, 'keep', '保留 · 主作品') +
              dbMergeCardHtml(j.from, 'drop', '并入 · 合并后隐藏') +
            '</div>' +
            '<div class="db-merge-result">' +
              '<div class="db-merge-result-title">合并后</div>' +
              '<ul>' +
                '<li><b>展示名</b>：' + esc(r.displayName || '') + '</li>' +
                '<li><b>名称并集</b>：' + esc(dbMergeNamesText(r.names)) +
                  (addedTitles.length ? '<div class="db-merge-meta">新增标题：' + esc(addedTitles.slice(0, 6).join('、')) + (addedTitles.length > 6 ? ' …' : '') + '</div>' : '') +
                  (addedAlias > 0 ? '<div class="db-merge-meta">新增别名 ' + addedAlias + ' 个</div>' : '') + '</li>' +
                '<li><b>其它公共字段</b>（本编辑弹窗里的）：' + esc(other) + '；封面/横幅候选并集（被并入作品的封面进候选，不会丢）。</li>' +
                '<li><b>各平台记录原样保留</b>：' + (mergedPlats.length
                  ? esc(mergedPlats.slice(0, 8).join('；') + (mergedPlats.length > 8 ? ' …' : ''))
                  : '无') + '（共 ' + (r.gameCount || 0) + ' 条，总时长 ' + esc(dbMergeMinText(r.totalMinutes)) + '）<div class="db-merge-meta">每条的游玩时长、游玩平台、成就、游玩记录、玩家回忆（本次共 ' + (r.screenshotCount || 0) + ' 张）、评论（共 ' + (r.reviewCount || 0) + ' 篇）都留在各自平台条目下，不修改、不合并；只是两条作品合成一条，共用上面这份公共资料。</div></li>' +
                conflicts +
              '</ul>' +
            '</div>' +
            '<div class="db-merge-actions">' +
              '<span class="db-merge-note">确认后会刷新弹窗到合并后的作品；当前弹窗里未保存的其它字段改动不会保留。合并可以事后撤销（只针对最近一次合并）。</span>' +
              '<button type="button" class="src-btn" id="db-merge-cancel">返回重选</button>' +
              '<button type="button" class="src-btn db-merge-confirm" id="db-merge-confirm">确认合并</button>' +
            '</div>' +
          '</div>';
        var cancelBtn = state.previewEl.querySelector('#db-merge-cancel');
        if (cancelBtn) cancelBtn.addEventListener('click', function () {
          state.candidate = null; state.preview = null; state.previewEl.innerHTML = '';
        });
        var okBtn = state.previewEl.querySelector('#db-merge-confirm');
        if (okBtn) okBtn.addEventListener('click', function () { dbMergeConfirm(state, okBtn); });
      })
      .catch(function (e) {
        if (dbMergeState === state) state.hintEl.textContent = '预览出错：' + ((e && e.message) || e);
      });
  }

  function dbMergeBind(g) {
    var box = document.getElementById('db-merge');
    if (!box) return;
    var state = {
      g: g, dir: 'into', results: [], candidate: null, preview: null, busy: false,
      hintEl: document.getElementById('db-merge-hint'),
      resultsEl: document.getElementById('db-merge-results'),
      previewEl: document.getElementById('db-merge-preview'),
    };
    dbMergeState = state;
    var q = document.getElementById('db-merge-q');
    var go = document.getElementById('db-merge-go');

    [].forEach.call(box.querySelectorAll('input[name="db-merge-dir"]'), function (r) {
      r.addEventListener('change', function () {
        if (!r.checked) return;
        state.dir = r.value;
        if (state.candidate) dbMergeShowPreview(state, state.candidate);
      });
    });

    function doSearch() {
      var text = String(q.value || '').trim();
      if (!text) { state.hintEl.textContent = '先输入要搜索的游戏名、别名或平台 ID。'; return; }
      state.hintEl.textContent = '正在搜索…';
      state.resultsEl.innerHTML = '';
      state.previewEl.innerHTML = '';
      state.results = []; state.candidate = null; state.preview = null;
      fetch('/api/work/merge/search?q=' + encodeURIComponent(text) + '&exclude=' + encodeURIComponent(g.id))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (dbMergeState !== state) return;
          if (!j || !j.ok) { state.hintEl.textContent = '搜索失败：' + ((j && j.error) || '未知错误'); return; }
          state.results = j.results || [];
          state.hintEl.textContent = state.results.length
            ? '找到 ' + state.results.length + ' 条作品，点一条查看合并预览。'
            : '没有找到其它作品，换个关键词试试（中英日文名、别名、平台 ID 都能搜）。';
          state.resultsEl.innerHTML = state.results.map(function (s, i) {
            var namesInline = dbMergeNamesInline(s.names, s.displayName);
            var pcount = {};
            (s.games || []).forEach(function (gm) {
              var pn = dbPlatName(gm.platform);
              pcount[pn] = (pcount[pn] || 0) + 1;
            });
            var tags = Object.keys(pcount).map(function (pn) {
              return '<span class="db-tag">' + esc(pn) + (pcount[pn] > 1 ? ' ×' + pcount[pn] : '') + '</span>';
            }).join('') || '<span class="db-tag warn">没有平台记录</span>';
            return '<div class="db-merge-item" data-idx="' + i + '">' +
              (s.cover ? '<img class="db-merge-thumb" src="' + esc(s.cover) + '" alt="">' : '<div class="db-merge-thumb"></div>') +
              '<div class="db-merge-item-info">' +
                '<div class="db-merge-nm">' + esc(s.displayName || s.id) + '</div>' +
                '<div class="db-merge-item-sub">' +
                  tags +
                  (namesInline ? '<span class="db-merge-dim">' + esc(namesInline) + '</span>' : '') +
                '</div>' +
                (function () {
                  var titles = (s.games || []).map(function (gm) { return gm.title; }).filter(function (t, i, arr) {
                    return t && t !== s.displayName && arr.indexOf(t) === i;
                  });
                  return titles.length ? '<div class="db-merge-meta db-merge-dim">平台标题：' + esc(titles.slice(0, 3).join(' / ') + (titles.length > 3 ? ' …' : '')) + '</div>' : '';
                })() +
                '<div class="db-merge-meta">' + esc(s.gameCount + ' 条平台记录 · 总时长 ' + dbMergeMinText(s.totalMinutes)) +
                  (s.releaseDate ? ' · ' + esc(s.releaseDate) : '') +
                  ((s.developers || []).length ? ' · ' + esc(s.developers[0]) : '') + '</div>' +
              '</div>' +
              '<span class="db-merge-pick">查看合并预览 →</span>' +
            '</div>';
          }).join('');
          [].forEach.call(state.resultsEl.querySelectorAll('.db-merge-item'), function (el) {
            el.addEventListener('click', function () {
              var cand = state.results[Number(el.getAttribute('data-idx'))];
              if (cand) dbMergeShowPreview(state, cand);
            });
          });
        })
        .catch(function (e) { if (dbMergeState === state) state.hintEl.textContent = '搜索出错：' + ((e && e.message) || e); });
    }
    go.addEventListener('click', doSearch);
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    var undoBtn = document.getElementById('db-merge-undo');
    if (undoBtn) undoBtn.addEventListener('click', function () { dbMergeUndo(state, undoBtn); });

    // 打开弹窗时查一下：这个作品最近一次合并是否还能撤销（没有本次提示时显示）
    if (!(dbMergeNotice && dbMergeNotice.rootId === g.id)) {
      fetch('/api/work/merge/status?id=' + encodeURIComponent(g.id))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (dbMergeState !== state || !j || !j.ok || !j.undo) return;
          var u = j.undo;
          dbMergeNotice = {
            rootId: g.id, undoId: u.id,
            text: '最近一次合并（' + String(u.createdAt || '').replace('T', ' ').slice(0, 16) + '）把「' + (u.fromNames || []).join('、') + '」并入了当前作品。',
          };
          var boxEl = document.getElementById('db-merge');
          if (boxEl && !document.getElementById('db-merge-notice')) {
            var div = document.createElement('div');
            div.className = 'db-merge-notice'; div.id = 'db-merge-notice';
            div.innerHTML = esc(dbMergeNotice.text) + ' <button type="button" class="src-btn" id="db-merge-undo">撤销这次合并</button>';
            boxEl.insertBefore(div, boxEl.querySelector('.db-merge-dir'));
            var ub = div.querySelector('#db-merge-undo');
            if (ub) ub.addEventListener('click', function () { dbMergeUndo(state, ub); });
          }
        }).catch(function () { /* 状态读不到不影响手动合并 */ });
    }
  }

  function dbCloseEdit() {
    document.getElementById('db-edit-mask').style.display = 'none';
    dbEditId = null;
    dbEditNames = { 'zh-Hans': '', 'zh-Hant': '', en: '', ja: '' };
    dbYdDraft = null;
    dbMergeNotice = null;
    dbMergeOriginId = null;
    dbMergeState = null;
  }

  function dbSaveEdit() {
    var g = dbGetGame(dbEditId);
    var hint = document.getElementById('db-edit-hint');
    if (!g || !hint) return;
    var val = function (key) { return String(document.getElementById('db-e-' + key).value || '').trim(); };
    var splitList = function (s) {
      return s ? s.split(/[,，、;；]/).map(function (t) { return t.trim(); }).filter(Boolean) : [];
    };
    var name = val('displayName');
    if (!name) { hint.textContent = '显示名不能为空。'; return; }
    hint.textContent = '正在保存…';
    var entry = JSON.parse(JSON.stringify(g));
    entry.overrides = Object.assign({}, g.overrides || {});
    var locked = [];
    if (name !== g.displayName) { entry.displayName = name; entry.overrides.displayName = true; locked.push(true); }
    // 四语种名称：只把相对打开时基准有改动的语种提交给后端，写 SQLite work_name（source='manual'）。
    var langFields = [['zh-Hans', 'zhHans'], ['zh-Hant', 'zhHant'], ['en', 'en'], ['ja', 'ja']];
    var langVals = {};
    var namesByLang = {};
    var namesDirty = false;
    langFields.forEach(function (pair) {
      var lang = pair[0];
      var v = val(pair[1]);
      langVals[lang] = v;
      var base = dbEditNames && dbEditNames[lang] != null ? String(dbEditNames[lang]).trim() : '';
      if (v !== base) { namesByLang[lang] = v; namesDirty = true; }
    });
    if (namesDirty) {
      entry.names = Object.assign({}, entry.names || {});
      entry.names.zhHans = langVals['zh-Hans'] || null;
      entry.names.zhHant = langVals['zh-Hant'] || null;
      entry.names.en = langVals.en || null;
      entry.names.ja = langVals.ja || null;
      entry.names.zh = langVals['zh-Hans'] || langVals['zh-Hant'] || null;
      entry.names.zhSource = entry.names.zh ? 'manual' : null;
      entry.overrides.names = true;
      locked.push(true);
    }
    var aliasNew = splitList(val('aliases'));
    if (aliasNew.join('|') !== (g.aliases || []).join('|')) { entry.aliases = aliasNew; entry.overrides.aliases = true; locked.push(true); }
    var rd = val('releaseDate');
    if (rd !== (g.releaseDate || '')) { entry.releaseDate = rd || null; entry.overrides.releaseDate = true; locked.push(true); }
    var dv = splitList(val('developers'));
    if (dv.join('|') !== (g.developers || []).join('|')) { entry.developers = dv; entry.overrides.developers = true; locked.push(true); }
    var pb = splitList(val('publishers'));
    if (pb.join('|') !== (g.publishers || []).join('|')) { entry.publishers = pb; entry.overrides.publishers = true; locked.push(true); }
    var ge = splitList(val('genres'));
    if (ge.join('|') !== (g.genres || []).join('|')) { entry.genres = ge; entry.overrides.genres = true; locked.push(true); }
    var sd = val('shortDescription');
    if (sd !== (g.shortDescription || '')) { entry.shortDescription = sd || null; entry.overrides.shortDescription = true; locked.push(true); }
    if (locked.length) entry.meta = Object.assign({}, entry.meta, { manual: true });
    var payload = { entry: entry };
    if (namesDirty) payload.namesByLang = namesByLang;
    fetch('/api/library/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) {
        DB = null;                          // 强制下次重新读库
        hint.textContent = '已保存 ✓（锁定 ' + locked.length + ' 个字段' + (namesDirty ? '，语种名已写入 work_name' : '') + '）';
        setTimeout(function () { dbCloseEdit(); dbLoad().then(renderDatabase); }, 500);
      } else {
        hint.textContent = '保存失败：' + ((j && j.error) || '未知错误');
      }
    }).catch(function (e) { hint.textContent = '保存出错：' + e.message; });
  }

  /* ---- 添加游戏向导 ---- */
  function openDbAdd() { document.getElementById('db-add-mask').style.display = 'flex'; }
  function closeDbAdd() { document.getElementById('db-add-mask').style.display = 'none'; }

  function dbDoSearch() {
    var q = String(document.getElementById('db-add-q').value || '').trim();
    var src = String(document.getElementById('db-add-source').value || 'auto');
    var resEl = document.getElementById('db-add-results');
    var hint = document.getElementById('db-add-hint');
    if (!q) { hint.textContent = '先输入游戏名。'; return; }
    hint.textContent = '正在从' + (src === 'bangumi' ? ' Bangumi ' : src === 'steam' ? ' Steam ' : ' Steam ') + '搜索「' + q + '」…（国内网络偶尔很慢，最长约 40 秒）';
    resEl.innerHTML = '';
    fetch('/api/library/search?q=' + encodeURIComponent(q) + '&source=' + encodeURIComponent(src)).then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) { hint.textContent = '搜索失败：' + (j.error || '未知错误') + '（可改用下方手动添加）'; return; }
        var items = j.items || [];
        var tookMs = Number(j.tookMs || 0);
        var tookTxt = tookMs > 0 ? '（用时 ' + (tookMs / 1000).toFixed(1).replace(/\.0$/, '') + ' 秒）' : '';
        if (!items.length) {
          hint.textContent = (j.source === 'bangumi' ? 'Bangumi 也没搜到。' : '没搜到。')
            + '可以在上面把数据源切成「Bangumi」再试（Bangumi 的中文译名最全，Steam 搜不到的中文名它多半有），或用下方「手动添加」。' + tookTxt;
          return;
        }
        var srcLabel = j.source === 'bangumi' ? 'Bangumi' : 'Steam';
        var switchTxt = j.switched ? '（Steam 没搜到，已自动切换到 Bangumi）' : '';
        var partial = items.filter(function (it) { return it.partial; }).length;
        hint.textContent = '找到 ' + items.length + ' 条，来自 ' + srcLabel + switchTxt + '，点一条添加：' + tookTxt
          + (partial ? '（其中 ' + partial + ' 条 Steam 详情没拉到，先用商店列表信息显示，可稍后重试补全）' : '');
        resEl.innerHTML = items.map(function (it, i) {
          var isBgm = it.source === 'bangumi';
          var srcTag = isBgm
            ? '<span style="margin-left:6px;font-size:12px;font-weight:400;opacity:.85;background:rgba(255,255,255,.12);padding:1px 6px;border-radius:4px">Bangumi</span>'
            : '';
          var subBits = isBgm
            ? [it.releaseDate ? String(it.releaseDate).slice(0, 10) : '', (it.nameOriginal || it.nameEn) && (it.nameOriginal || it.nameEn) !== it.nameZh ? (it.nameOriginal || it.nameEn) : '']
            : [it.releaseDate ? String(it.releaseDate).slice(0, 4) : '', (it.developers || [])[0] || '',
              it.partial ? '资料未完整' : '成就 ' + (it.achievements || 0)];
          var partialTag = it.partial
            ? '<span style="margin-left:6px;font-size:12px;font-weight:400;opacity:.85">网络不稳，资料未完整（可重试）</span>' : '';
          return '<div class="db-res" data-i="' + i + '">' +
            (it.cover ? '<img src="' + it.cover + '" alt="">' : '<div style="width:92px"></div>') +
            '<div class="r-main"><div class="r-name">' + esc(it.nameZh || it.nameEn) +
            (it.nameZh && it.nameEn && it.nameZh !== it.nameEn ? ' <span style="opacity:.6;font-weight:400">' + esc(it.nameEn) + '</span>' : '') +
            srcTag + partialTag + '</div>' +
            '<div class="r-sub">' + esc(subBits.filter(Boolean).join(' · ')) + '</div></div></div>';
        }).join('');
        [].forEach.call(resEl.querySelectorAll('.db-res'), function (el) {
          el.addEventListener('click', function () { dbAddItem(items[Number(el.getAttribute('data-i'))]); });
        });
      }).catch(function (e) {
        hint.textContent = '搜索出错：' + e.message + '（可改用下方手动添加）';
      });
  }

  function dbAddItem(it) {
    var hint = document.getElementById('db-add-hint');
    var isBgm = it.source === 'bangumi';
    function finish(d) {
      var names = d.names || {};
      // 兜底：Bangumi 详情没取到 / Steam 结果没有 names 对象
      if (!d.names && isBgm) {
        if (d.nameZh) names['zh-Hans'] = d.nameZh;
        var orig = d.nameOriginal || d.nameEn || '';
        if (orig) {
          if (/[\u3040-\u30ff]/.test(orig)) names.ja = orig;
          else if (/[A-Za-z]/.test(orig) && !/[\u4e00-\u9fff]/.test(orig)) names.en = orig;
        }
      }
      var zh = names['zh-Hans'] || names['zh-Hant'] || d.nameZh || null;
      var zhHant = names['zh-Hant'] || null;
      var ja = names.ja || null;
      var en = names.en || (isBgm ? null : (d.nameEn || null));
      var disp = (isBgm ? (zh || zhHant || d.nameZh || d.nameOriginal || d.nameEn) : (d.nameZh || d.nameEn || '')) || '';
      var aliases = Array.isArray(d.aliases) ? d.aliases.slice() : [];
      var cover = d.cover || it.cover || null;
      var id = isBgm ? dbSlug(zh || zhHant || d.nameOriginal || d.nameEn) + '-bgm' + d.bgmId : dbSlug(d.nameEn || d.nameZh);
      var entry = {
        id: id,
        displayName: disp,
        names: { en: en || null, zh: zh, zhHans: zh, zhHant: zhHant, ja: ja, zhSource: zh ? (isBgm ? 'bangumi' : 'steam-cn') : null },
        aliases: aliases,
        releaseDate: d.releaseDate || null,
        releaseDatePrecision: d.releaseDate ? (String(d.releaseDate).length <= 4 ? 'year' : 'day') : 'unknown',
        developers: d.developers || [],
        publishers: d.publishers || [],
        genres: d.genres || [],
        categories: [],
        tags: [],
        shortDescription: d.shortDescription || d.summary || '',
        description: d.summary || null,
        cover: cover,
        headerImage: cover,
        platforms: isBgm
          ? [{ platform: 'bangumi', externalId: d.bgmId, name: disp || d.nameOriginal || d.nameEn, verified: false }]
          : [{ platform: 'steam', externalId: d.appid, name: d.nameZh || d.nameEn, verified: true }],
        achievements: { total: d.achievements || 0, hasAchievements: (d.achievements || 0) > 0, source: isBgm ? null : 'steam-appdetails', items: [] },
        links: isBgm
          ? { bangumi: 'https://bgm.tv/subject/' + d.bgmId + '/' }
          : { steam: 'https://store.steampowered.com/app/' + d.appid + '/' },
        overrides: {},
        meta: {
          sources: isBgm ? ['bangumi'] : ['steam-cn', 'steam-en'],
          fetchedAt: new Date().toISOString(),
          manual: false,
          notes: isBgm ? '来自 Bangumi（搜索 + 详情：多语种名、别名、发售日、厂商、类型、简介）。' : '',
        },
      };
      hint.textContent = '正在添加「' + disp + '」并下载封面…';
      fetch('/api/library/add', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id, entry: entry }),
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (!j.ok) { hint.textContent = '添加失败：' + (j.error || '未知错误'); return; }
        hint.textContent = '已添加「' + disp + '」（库内共 ' + j.count + ' 款）。';
        document.getElementById('db-add-results').innerHTML = '';
        DB = null;
        renderDatabase();
      }).catch(function (e) { hint.textContent = '添加失败：' + e.message; });
    }
    if (isBgm && it.bgmId && !it.names) {
      hint.textContent = '正在读取 Bangumi 详情资料（多语种名、别名、发售日、厂商、类型、简介）…';
      fetch('/api/bangumi/subject?id=' + encodeURIComponent(it.bgmId))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (j && j.ok && j.item) finish(Object.assign({}, it, j.item));
          else finish(it);
        })
        .catch(function () { finish(it); });
      return;
    }
    finish(it);
  }

  function dbAddManual() {
    var nameEl = document.getElementById('db-manual-name');
    var aliasEl = document.getElementById('db-manual-alias');
    var hint = document.getElementById('db-add-hint');
    var name = String(nameEl.value || '').trim();
    if (!name) { hint.textContent = '请填游戏名。'; return; }
    var aliases = String(aliasEl.value || '').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
    var id = dbSlug(name);
    var entry = {
      id: id, displayName: name,
      names: { en: /[\u4e00-\u9fa5]/.test(name) ? null : name, zh: /[\u4e00-\u9fa5]/.test(name) ? name : null, zhSource: 'manual' },
      aliases: aliases, releaseDate: null, releaseDatePrecision: 'unknown',
      developers: [], publishers: [], genres: [], categories: [], tags: [],
      shortDescription: null, description: null, cover: null, headerImage: null,
      platforms: [],
      achievements: { total: 0, hasAchievements: false, source: null, items: [] },
      links: {}, overrides: {},
      meta: { sources: [], fetchedAt: null, manual: true, notes: '纯手动添加' },
    };
    fetch('/api/library/add', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id, entry: entry }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) { hint.textContent = '添加失败：' + (j.error || '未知错误'); return; }
      hint.textContent = '已手动添加「' + name + '」（库内共 ' + j.count + ' 款）。';
      nameEl.value = ''; aliasEl.value = '';
      DB = null;
      renderDatabase();
    }).catch(function (e) { hint.textContent = '添加失败：' + e.message; });
  }

  /* ============================ 维护页：每日数据导入情况（2026-11-23） ============================ */
  /* 数据源 /api/dailysync/history：按天归档的各平台同步结果。失败优先展示，不用翻服务日志。 */

  // 每日同步的 9 个平台 key → 中文名（顺序 = 展示顺序，和 daily_sync.mjs 的 ORDER 一致）
  var MAINT_PLATFORMS = [
    { key: 'steam',    name: 'Steam' },
    { key: 'xbox',     name: 'Xbox' },
    { key: 'nintendo', name: 'Nintendo' },
    { key: 'epic',     name: 'Epic' },
    { key: 'ra',       name: 'Retro' },
    { key: 'playnite', name: 'Playnite' },
    { key: 'phone',    name: '手机' },
    { key: 'ns-cfw',   name: '老 Switch' },
    { key: 'ns-3ds',   name: '3DS' },
  ];
  var MAINT_STATE = {
    ok:      { label: '成功', cls: 'ok' },
    failed:  { label: '失败', cls: 'failed' },
    skipped: { label: '跳过', cls: 'skipped' },
  };

  /** 把一次平台结果压成一句人话（数量 / 跳过原因 / 错误） */
  function maintNote(r) {
    if (!r) return '无记录';
    if (r.state === 'failed') return r.error || r.reason || '失败（无详情）';
    if (r.note) return r.note;                       // 如「跳过：not-newer」
    var bits = [];
    if (r.count != null) bits.push(r.count + ' 款');
    if (r.withPlaytime != null) bits.push('时长 ' + r.withPlaytime + ' 款');
    if (r.playtime && r.playtime.state === 'failed') bits.push('时长失败：' + (r.playtime.reason || '未知'));
    if (r.playtime && r.playtime.state === 'ok' && r.playtime.total != null) bits.push('时长 ' + r.playtime.got + '/' + r.playtime.total);
    if (r.archived != null) bits.push('补档 ' + r.archived);
    return bits.length ? bits.join(' · ') : '正常';
  }

  /** 单日汇总：ok / failed / skipped 计数 + 整体状态 */
  function maintDayStat(results) {
    var s = { ok: 0, failed: 0, skipped: 0, missing: 0 };
    MAINT_PLATFORMS.forEach(function (p) {
      var r = results && results[p.key];
      var st = r && r.state;
      if (st === 'ok') s.ok++;
      else if (st === 'failed') s.failed++;
      else if (st === 'skipped') s.skipped++;
      else s.missing++;
    });
    s.overall = s.failed > 0 ? 'failed' : 'ok';
    return s;
  }

  function maintTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    // 用北京时间显示（和用户日常口径一致）
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).format(d);
  }

  /* ============================ 维护页：游典图鉴登录态（2026-12-24） ============================ */
  /* Cookie（yd_session + CloudFront 签名 yd_cdn_exp）会过期；入口放维护页：粘贴整行 → 保存并实测。 */
  function youdianTimeText(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d);
  }
  function renderYoudianPanel() {
    var el = document.getElementById('maint-youdian');
    if (!el) return;
    if (window.GH_STATIC) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="maint-backup-card"><div class="maint-loading">正在读取游典图鉴登录态…</div></div>';
    fetch('/api/youdian/status')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { renderYoudianData(d); })
      .catch(function (e) {
        el.innerHTML = '<div class="maint-backup-card"><div class="maint-empty">读取游典图鉴登录态失败：' + esc(e.message) + '</div></div>';
      });
  }
  function runYdTest(msgEl) {
    if (!msgEl) msgEl = document.getElementById('yd-msg');
    var btn = document.getElementById('yd-test');
    if (btn) btn.disabled = true;
    if (msgEl) msgEl.textContent = '正在测试连接（发一次搜索，遵循 1.5 秒节流）…';
    fetch('/api/youdian/test', { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var b = document.getElementById('yd-test'); if (b) b.disabled = false;
        var m = document.getElementById('yd-msg'); if (!m) return;
        if (!j || !j.ok) { m.textContent = '测试失败：' + ((j && j.error) || '未知错误'); return; }
        m.textContent = '✓ 连接正常：搜索「' + (j.query || '') + '」返回 ' + (j.items || 0) + ' 条，用时 ' +
          (j.tookMs != null ? j.tookMs + ' ms' : 'OK');
      })
      .catch(function (e) {
        var b = document.getElementById('yd-test'); if (b) b.disabled = false;
        var m = document.getElementById('yd-msg'); if (m) m.textContent = '测试出错：' + e.message;
      });
  }
  function renderYoudianData(d) {
    var el = document.getElementById('maint-youdian');
    if (!el) return;
    if (!d || !d.ok) {
      el.innerHTML = '<div class="maint-backup-card"><div class="maint-empty">读取游典图鉴登录态失败</div></div>';
      return;
    }
    var state;
    if (!d.configured) {
      state = '<span class="yd-state bad">未配置</span>还没有保存 Cookie：游典图鉴的搜索和图片都无法使用。';
    } else if (d.expired) {
      state = '<span class="yd-state bad">已过期</span>Cookie 里的 CDN 图片签名已于 ' +
        esc(youdianTimeText(d.expiresAt)) + ' 过期；通常后端下次搜索/取图会自动向站点续期（也可先点「测试当前连接」）；只有登录态失效才需要重新复制整行 Cookie。';
    } else {
      state = '<span class="yd-state ok">已配置</span>' +
        (d.expiresAt
          ? 'CDN 图片签名有效期至 ' + esc(youdianTimeText(d.expiresAt)) + '（站点每次响应会自动续约 1 小时，后端会自动保存，平时不用管）；只有登录态失效才需要重新粘贴。'
          : '（Cookie 里没解析到 yd_cdn_exp 过期时间；失效时搜索会直接提示重新更新）');
    }
    el.innerHTML =
      '<div class="maint-backup-card">' +
        '<div class="mb-title">游典图鉴登录态 <span class="mb-sub">老游戏封面源 · Cookie 只存本机 config/youdian.json，不进代码、不下发网页</span></div>' +
        '<div class="mb-status" id="yd-state">' + state + '</div>' +
        '<div class="yd-help">更新步骤：<b>①</b> 点「打开游典图鉴」登录（已登录会直接进站）；<b>②</b> 按 <b>F12</b> → Network（网络）→ 刷新页面 → 点任意一个 <code>db.youdian.games</code> 请求 → 在 Request Headers（请求标头）里找到 <code>Cookie:</code> 整行，复制冒号后的整串值；<b>③</b> 粘贴到下面，点「保存并测试」。</div>' +
        '<div class="mb-row" style="margin-top:8px">' +
          '<button class="src-btn" id="yd-open" type="button">打开游典图鉴 ↗</button>' +
        '</div>' +
        '<textarea id="yd-cookie" class="mb-input yd-textarea" placeholder="粘贴 Cookie 整行（含 yd_session=… 与 yd_cdn_exp=…；可以带 Cookie: 前缀）" autocomplete="off" spellcheck="false"></textarea>' +
        '<div class="mb-row">' +
          '<button class="src-btn active" id="yd-save" type="button">保存并测试</button>' +
          '<button class="src-btn" id="yd-test" type="button">测试当前连接</button>' +
          '<span class="hint" id="yd-msg"></span>' +
        '</div>' +
      '</div>';
    var openBtn = document.getElementById('yd-open');
    var saveBtn = document.getElementById('yd-save');
    var testBtn = document.getElementById('yd-test');
    var msgEl = document.getElementById('yd-msg');
    if (openBtn) openBtn.onclick = function () {
      window.open('https://db.youdian.games/', '_blank', 'noopener,noreferrer');
    };
    if (testBtn) testBtn.onclick = function () { runYdTest(msgEl); };
    if (saveBtn) saveBtn.onclick = function () {
      var cookie = String((document.getElementById('yd-cookie') || {}).value || '').trim();
      if (!cookie) { msgEl.textContent = '先把复制到的 Cookie 粘贴到上面的框里。'; return; }
      saveBtn.disabled = true;
      msgEl.textContent = '正在保存…';
      fetch('/api/youdian/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cookie: cookie }),
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.ok) {
          saveBtn.disabled = false;
          msgEl.textContent = '保存失败：' + ((j && j.error) || '未知错误');
          return;
        }
        renderYoudianData(j);
        runYdTest(null);
      }).catch(function (e) {
        saveBtn.disabled = false;
        msgEl.textContent = '保存失败：' + e.message;
      });
    };
  }

  /* ============================ 每周自动备份（2026-12-24） ============================ */
  function backupSize(n) {
    n = Number(n) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }
  function backupTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d);
  }
  function renderBackupPanel() {
    var el = document.getElementById('maint-backup');
    if (!el) return;
    if (window.GH_STATIC) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="maint-backup-card"><div class="maint-loading">正在读取备份状态…</div></div>';
    fetch('/api/backup/status')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { renderBackupData(d); })
      .catch(function (e) {
        el.innerHTML = '<div class="maint-backup-card"><div class="maint-empty">读取备份设置失败：' + esc(e.message) + '</div></div>';
      });
  }
  function renderBackupData(d) {
    var el = document.getElementById('maint-backup');
    if (!el) return;
    if (!d || !d.ok) {
      el.innerHTML = '<div class="maint-backup-card"><div class="maint-empty">读取备份设置失败</div></div>';
      return;
    }
    var backups = d.backups || [];
    var listHtml = backups.length
      ? '<div class="mb-files">' + backups.slice().reverse().map(function (b) {
          return '<div class="mb-file"><span>' + esc(b.name) + '</span><span>' + backupSize(b.size) + '</span></div>';
        }).join('') + '</div>'
      : '';
    var status;
    if (!d.configured) {
      status = '还没有设置备份目录（备份会存到该目录，每周一次，最多保留 ' + (d.keep || 3) + ' 份）';
    } else if (d.lastOkAt) {
      status = '上次备份：' + backupTime(d.lastOkAt) + ' · ' + esc(String(d.lastFile || '').split(/[\\/]/).pop()) +
        (d.due ? ' · 已到每周周期，下次检查会自动备份' : ' · 下次自动备份约 ' + backupTime(d.dueAt));
    } else {
      status = '已设置目录，还没有备份过 · 点「立即备份」马上做一份，之后每周自动备份';
    }
    el.innerHTML =
      '<div class="maint-backup-card">' +
        '<div class="mb-title">数据库自动备份 <span class="mb-sub">每周一次 · 最多保留 ' + (d.keep || 3) + ' 份（超出自动删最旧的）</span></div>' +
        '<div class="mb-row">' +
          '<input id="mb-dir" class="mb-input" type="text" placeholder="例如 Y:\\game_hub_backups（本机完整路径）" value="' + esc(d.dir || '') + '">' +
          '<button id="mb-save" class="src-btn" type="button">保存路径</button>' +
          '<button id="mb-run" class="src-btn" type="button">立即备份</button>' +
        '</div>' +
        '<div class="mb-status" id="mb-status">' + status + '</div>' +
        (d.lastError ? '<div class="mb-error">上次失败：' + esc(d.lastError) + '</div>' : '') +
        listHtml +
      '</div>';
    var saveBtn = document.getElementById('mb-save');
    var runBtn = document.getElementById('mb-run');
    var input = document.getElementById('mb-dir');
    var stEl = document.getElementById('mb-status');
    if (saveBtn) saveBtn.onclick = function () {
      var dir = String((input && input.value) || '').trim();
      stEl.textContent = '正在保存路径…';
      saveBtn.disabled = true;
      fetch('/api/backup/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: dir }),
      }).then(function (r) { return r.json(); }).then(function (j) {
        saveBtn.disabled = false;
        if (!j || !j.ok) { stEl.textContent = '保存失败：' + ((j && j.error) || '未知错误'); return; }
        renderBackupData(j);
      }).catch(function (e) {
        saveBtn.disabled = false;
        stEl.textContent = '保存失败：' + e.message;
      });
    };
    if (runBtn) runBtn.onclick = function () {
      runBtn.disabled = true;
      stEl.textContent = '正在备份（VACUUM INTO）…';
      fetch('/api/backup/run', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
        runBtn.disabled = false;
        if (!j || !j.ok) { stEl.textContent = '备份失败：' + ((j && j.error) || '未知错误'); return; }
        renderBackupPanel();
        setTimeout(function () {
          var s = document.getElementById('mb-status');
          if (s) s.textContent = '✓ 备份完成：' + (j.name || '') + '（' + backupSize(j.bytes) + '，当前保留 ' + j.kept + ' 份' +
            (j.pruned && j.pruned.length ? '，已删旧份 ' + j.pruned.length + ' 个' : '') + '）';
        }, 80);
      }).catch(function (e) {
        runBtn.disabled = false;
        stEl.textContent = '备份失败：' + e.message;
      });
    };
  }

  function renderMaintenance() {
    renderYoudianPanel();
    renderBackupPanel();
    var el = document.getElementById('maint-content');
    if (!el) return;
    el.innerHTML = '<div class="maint-loading">正在读取导入记录…</div>';
    fetch('/api/dailysync/history')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) { renderMaintenanceData(el, data); })
      .catch(function (e) {
        el.innerHTML = '<div class="maint-empty">读取导入记录失败：' + esc(e.message) +
          '<br><span class="muted">本地服务需在运行时才能查看历史；线上只读版不提供此数据。</span></div>';
      });
  }

  function renderMaintenanceData(el, data) {
    var days = (data && data.days) || {};
    var keys = Object.keys(days).sort().reverse();   // 最新一天在前
    if (!keys.length) {
      el.innerHTML = '<div class="maint-empty">还没有导入记录。服务运行满 20 秒后会自动做一次每日同步，之后这里就能看到每天的成功/失败情况。</div>';
      return;
    }

    // 顶部汇总：最近 14 天里，有失败的天数 / 全成功的天数
    var recent = keys.slice(0, 14);
    var failDays = 0, cleanDays = 0;
    recent.forEach(function (k) {
      var st = maintDayStat(days[k] && days[k].results);
      if (st.failed > 0) failDays++; else cleanDays++;
    });

    var summary =
      '<div class="maint-summary">' +
        '<div class="maint-sum-card"><div class="n">' + keys.length + '</div><div class="l">已记录天数</div></div>' +
        '<div class="maint-sum-card ' + (failDays ? 'bad' : '') + '"><div class="n">' + failDays + '</div><div class="l">近14天有失败</div></div>' +
        '<div class="maint-sum-card"><div class="n">' + cleanDays + '</div><div class="l">近14天全成功</div></div>' +
      '</div>';

    var html = summary + '<div class="maint-days">';
    keys.forEach(function (day) {
      var rec = days[day] || {};
      var results = rec.results || {};
      var st = maintDayStat(results);
      var dayCls = st.failed > 0 ? 'has-fail' : '';

      // 平台格子：每个平台一个小块，失败红、成功绿、跳过灰
      var cells = MAINT_PLATFORMS.map(function (p) {
        var r = results[p.key];
        var state = (r && r.state) || 'missing';
        var meta = MAINT_STATE[state] || { label: '无记录', cls: 'missing' };
        var note = maintNote(r);
        return '<div class="maint-cell ' + meta.cls + '" title="' + esc(p.name + '：' + note) + '">' +
          '<span class="mc-name">' + esc(p.name) + '</span>' +
          '<span class="mc-state">' + esc(meta.label) + '</span>' +
          (state === 'failed' ? '<span class="mc-note">' + esc(note) + '</span>' : '') +
          '</div>';
      }).join('');

      // 失败明细：只列失败的平台，一眼看到原因
      var fails = MAINT_PLATFORMS.filter(function (p) {
        return results[p.key] && results[p.key].state === 'failed';
      });
      var failHtml = fails.length
        ? '<div class="maint-fails">' + fails.map(function (p) {
            return '<div class="maint-fail-row"><b>' + esc(p.name) + '</b><span>' + esc(maintNote(results[p.key])) + '</span></div>';
          }).join('') + '</div>'
        : '';

      var timeInfo = rec.startedAt ? ('开始 ' + maintTime(rec.startedAt)) : '';
      if (rec.finishedAt) timeInfo += (timeInfo ? ' · ' : '') + ('完成 ' + maintTime(rec.finishedAt));
      if (!rec.allDone && rec.finishedAt) timeInfo += ' · 未完成';

      html += '<div class="maint-day ' + dayCls + '">' +
        '<div class="maint-day-head">' +
          '<span class="md-date">' + esc(day) + '</span>' +
          '<span class="md-badge ' + (st.failed ? 'bad' : 'good') + '">' +
            (st.failed ? (st.failed + ' 项失败') : '全部成功') + '</span>' +
          '<span class="md-counts">' + st.ok + ' 成功 · ' + st.skipped + ' 跳过' + (st.missing ? ' · ' + st.missing + ' 无记录' : '') + '</span>' +
          (timeInfo ? '<span class="md-time">' + esc(timeInfo) + '</span>' : '') +
        '</div>' +
        '<div class="maint-cells">' + cells + '</div>' +
        failHtml +
        '</div>';
    });
    html += '</div>';
    el.innerHTML = html;
  }

  /* ============================ 导航与初始化 ============================ */

  function navigate(page) {
    currentPage = page;
    [].forEach.call(document.querySelectorAll('.nav-btn'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-page') === page);
    });
    [].forEach.call(document.querySelectorAll('.page'), function (p) {
      p.classList.toggle('active', p.id === 'page-' + page);
    });
    window.scrollTo(0, 0);   // 切页后回到顶部（上一页可能停得很深，尤其导入页）
    if (page === 'career') { renderCareer(); }
    if (page === 'library') { renderLibrary(); }
    if (page === 'db') { renderDatabase(); }
    if (page === 'maint') { renderMaintenance(); }
  }

  /** 某款游戏的数据来源平台名（可能有多个，用 / 连接），用于详情页标签 */
  function gameSourceLabel(game) {
    return (game.platforms || []).map(function (p) { return getPlatform(p.platform).name; }).join(' / ');
  }

  /**
   * 切换筛选（页签 / 侧边栏通用）：
   *  - src 为空或 'all' → 看「全部」（所有已接入平台合并展示）；
   *  - src 是具体平台且已拉取 → 只看那个平台；
   *  - 还没拉过 → 引导去「导入」页连接。
   * 数据本身始终用合并视图 DATA，靠 currentPlatform 筛选，不再整份数据切来切去。
   */
  function setSource(src) {
    if (src && src !== 'all') {
      if (!sourceData(src)) { navigate('import'); return; }
      currentPlatform = SOURCES[src].platform;
    } else {
      currentPlatform = 'all';
    }
    [].forEach.call(document.querySelectorAll('.src-btn[data-src]'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-src') === src);
    });
    currentPage = 'library';   // 切完直接带用户去看游戏库（原来停留原页，看起来像"没反应"）
    navigate('library');
  }

  /**
   * 供导入页调用：拉取 / 重建 / 补全完成后切到游戏库并刷新。
   * 数据源 = SQLite 标准库（重拉 /api/standard）；旧的 unified 入参已废弃、直接忽略。
   */
  window.__applyPlatformData = function (platform) {
    var def = SOURCES[platform];
    if (!def) return Promise.resolve();
    var btn = document.getElementById('src-' + platform + '-btn');
    if (btn) { btn.disabled = false; btn.title = ''; }   // 之前是禁用状态，拉取后放开
    return reloadStandardData().then(function () {
      refreshData();
      currentPlatform = def.platform || 'all';
      [].forEach.call(document.querySelectorAll('.src-btn[data-src]'), function (b) {
        b.classList.toggle('active', b.getAttribute('data-src') === platform);
      });
      currentPage = 'library';
      navigate('library');
      return true;
    });
  };

  /** 兼容旧调用（“查看我的 Steam”） */
  window.__applySteamData = function () {
    return window.__applyPlatformData('steam');
  };

  /* ==================== 资源补齐（后台任务进度，2026-10-21） ====================
   * 本地导入 Steam/Xbox 成功后服务端自动跑；这里只负责在导入页显示进度 + 手动补跑。
   * 轮询三闸门：确认在跑才启动 / 终态立刻 clearInterval / 硬上限 1800 次（约 1 小时）。
   */
  var syncTimer = null, syncPolls = 0;

  function fmtSyncState(st) {
    if (!st || !st.ok) return '状态获取失败';
    if (st.running) {
      var pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
      return '补齐中 ' + pct + '%（' + st.done + '/' + st.total + '）· 新下载 ' + st.okCount +
             ' · 跳过 ' + st.skipCount + ' · 失败 ' + st.failCount + ' · 当前：' + (st.current || '…');
    }
    if (st.total > 0 && st.finishedAt) {
      return '上次补齐完成：新下载 ' + st.okCount + ' · 跳过 ' + st.skipCount + ' · 失败 ' + st.failCount;
    }
    return '图片已完整，无需补齐';
  }

  function stopSyncPoll() {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  }

  function pollSyncState() {
    syncPolls++;
    if (syncPolls > 1800) stopSyncPoll();     // 硬上限，防止自激轮询（2026-10-19 事故教训）
    fetch('/api/assets/sync?brief=1')
      .then(function (r) { return r.json(); })
      .then(function (st) {
        var el = document.getElementById('assets-sync-status');
        if (el) el.textContent = fmtSyncState(st);
        if (!st || !st.running) stopSyncPoll();
      })
      .catch(function () { /* 服务端没起就不刷了 */ });
  }

  function initAssetSyncPanel() {
    var btn = document.getElementById('assets-sync-btn');
    if (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        fetch('/api/assets/sync', { method: 'POST' })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            btn.disabled = false;
            if (!j.ok && j.reason) {
              var el = document.getElementById('assets-sync-status');
              if (el) el.textContent = j.reason;
            }
            startSyncPoll();
          })
          .catch(function () { btn.disabled = false; });
      });
    }
    startSyncPoll();
  }

  function startSyncPoll() {
    if (syncTimer) return;                     // 闸门1：已在跑就不重复启动
    syncPolls = 0;
    pollSyncState();
    syncTimer = setInterval(pollSyncState, 2000);
  }

  function init() {
    // 自定义标记：必须在任何渲染之前注入，列表 / 详情 / 统计才都能看到
    applyCustomMarks();
    // 线上只读版：发布脚本把 GH_STATIC 改成 true，隐藏一切会写数据的功能
    if (window.GH_STATIC) document.body.classList.add('gh-static');
    if (!window.GH_STATIC) initAssetSyncPanel();
    [].forEach.call(document.querySelectorAll('.nav-btn'), function (b) {
      b.addEventListener('click', function () { navigate(b.getAttribute('data-page')); });
    });
    var maintBtn = document.getElementById('maint-refresh-btn');
    if (maintBtn) maintBtn.addEventListener('click', renderMaintenance);
    // 锚点直达：网址带 #import / #career 等就直接切到那一页（验证 / 分享定位用）
    var h0 = (location.hash || '').replace('#', '');
    if (h0 && document.getElementById('page-' + h0)) navigate(h0);
    // 只绑定带 data-src 的按钮（.src-btn 这个类在页面里也被普通按钮复用了）
    [].forEach.call(document.querySelectorAll('.src-btn[data-src]'), function (b) {
      b.addEventListener('click', function () { setSource(b.getAttribute('data-src')); });
    });
    // 还没拉取过的平台：灰掉并给出提示
    SOURCE_ORDER.forEach(function (s) {
      var btn = document.getElementById('src-' + s + '-btn');
      if (btn && !sourceData(s)) {
        btn.disabled = true;
        btn.title = '还没拉取过' + SOURCES[s].label.replace('我的 ', '') + '数据，去「导入」页连接后即可查看';
      }
    });
    // 游戏数据库页：搜索 / 筛选 / 排序 / 添加向导
    var dbSearch = document.getElementById('db-search');
    if (dbSearch) dbSearch.addEventListener('input', function () { renderDatabase(); });
    var dbFilterEl = document.getElementById('db-filter');
    if (dbFilterEl) dbFilterEl.addEventListener('change', function () { dbFilter = this.value; renderDatabase(); });
    var dbSortEl = document.getElementById('db-sort');
    if (dbSortEl) dbSortEl.addEventListener('change', function () { dbSort = this.value; renderDatabase(); });
    var dbAddBtn = document.getElementById('db-add-btn');
    if (dbAddBtn) dbAddBtn.addEventListener('click', openDbAdd);
    var dbClose = document.getElementById('db-add-close');
    if (dbClose) dbClose.addEventListener('click', closeDbAdd);
    var dbMask = document.getElementById('db-add-mask');
    if (dbMask) dbMask.addEventListener('click', function (e) { if (e.target === dbMask) closeDbAdd(); });
    var dbGoSearch = document.getElementById('db-add-search');
    if (dbGoSearch) dbGoSearch.addEventListener('click', dbDoSearch);
    var dbQ = document.getElementById('db-add-q');
    if (dbQ) dbQ.addEventListener('keydown', function (e) { if (e.key === 'Enter') dbDoSearch(); });
    var dbManualAdd = document.getElementById('db-manual-add');
    if (dbManualAdd) dbManualAdd.addEventListener('click', dbAddManual);
    // 导入页分区导航：点击滚到对应板块
    [].forEach.call(document.querySelectorAll('.imp-nav-btn'), function (b) {
      b.addEventListener('click', function () {
        var t = document.getElementById(b.getAttribute('data-target'));
        if (!t) return;
        [].forEach.call(document.querySelectorAll('.imp-nav-btn'), function (x) {
          x.classList.toggle('active', x === b);
        });
        t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    // 编辑资料弹窗
    var dbEditClose = document.getElementById('db-edit-close');
    if (dbEditClose) dbEditClose.addEventListener('click', dbCloseEdit);
    var dbEditMask = document.getElementById('db-edit-mask');
    if (dbEditMask) dbEditMask.addEventListener('click', function (e) { if (e.target === dbEditMask) dbCloseEdit(); });
    var dbEditSave = document.getElementById('db-edit-save');
    if (dbEditSave) dbEditSave.addEventListener('click', dbSaveEdit);

    renderLibrary();
    renderCareer();
  }

  // 标准数据就绪后再初始化：本地走 /api/standard 异步 fetch，线上静态镜像已同步注入。
  // 旧逻辑直接 init，会在 fetch 回来前渲染出空列表；这里统一等 GH_STD_READY。
  function boot() {
    var ready = window.GH_STD_READY || Promise.resolve();
    Promise.resolve(ready).then(init).catch(function (e) {
      console.error('[标准数据] 就绪失败，仍尝试渲染：', e);
      init();
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
