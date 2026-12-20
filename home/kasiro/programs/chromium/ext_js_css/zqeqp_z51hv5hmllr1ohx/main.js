(() => {
/* ============================================================
 *  FRAMEWORK
 * ============================================================ */
const Fw = (() => {
  /* ── Защита от двойного запуска ─────────────────────────────
   * Если включены ДВЕ версии скрипта (старая + новая одновременно),
   * они воюют за один DOM: одна ставит маркеры/баннер, вторая их
   * сносит (el.remove(), безусловный unmarkProfile) — и оба
   * экземпляра кормят свои MutationObserver → applyCurrent
   * крутится 60 раз/сек и грузит процессор. DOM-маркер ставится
   * СИНХРОННО, поэтому второй экземпляр (даже в другом изолированном
   * мире юзерскриптов) видит его и не стартует.
   * В Tampermonkey должна быть включена только ОДНА версия. */
  if (document.getElementById('fw-instance-guard')) {
    console.warn('[fw] Уже работает другой экземпляр этого скрипта — этот запуск отключён. '
      + 'Оставь в Tampermonkey только одну версию (старые отключи/удали).');
    return { __duplicate: true };
  }
  try {
    const guard = document.createElement('div');
    guard.id = 'fw-instance-guard';
    guard.style.display = 'none';
    (document.head || document.documentElement).appendChild(guard);
  } catch (e) { /* documentElement существует всегда */ }

  /* Статичные правила, без которых механизм баннера ломается: Vue при
   * перерисовке может затереть наш inline display:none у спрятанного
   * баннера (сброс style-атрибута) — дублируем скрытие CSS-правилом
   * по data-атрибуту. */
  function ensureCoreStyles() {
    let el = document.getElementById('fw-core-styles');
    if (el) return;
    el = document.createElement('style');
    el.id = 'fw-core-styles';
    el.textContent = '[data-fw-banner-hidden] { display: none !important; }';
    /* Если скрипт стартует раньше, чем появился <html> (например
     * @run-at document-start), documentElement ещё null — и appendChild
     * падал, обрывая весь фреймворк. В этом случае ждём DOMContentLoaded. */
    const host = document.head || document.documentElement;
    if (!host) {
      document.addEventListener('DOMContentLoaded', ensureCoreStyles, { once: true });
      return;
    }
    host.appendChild(el);
  }
  ensureCoreStyles();

  const PARTS = ['avatar', 'avatarFrame', 'banner', 'wallpaper'];
  const PRESETS = {
    all:      PARTS.slice(),
    profile:  PARTS.slice(),
    cosmetic: ['avatar', 'avatarFrame'],
    none:     [],
  };

  /* Селекторы внутри <a>, по которым сажаем аватар/фрейм — покрывают и профиль, и списки */
  const AVATAR_SELECTORS = ['.avatar-pic img', '.avatar-wrapper__img img'];
  const FRAME_SELECTORS  = ['.avatar-frame img'];

  const state = {
    selfHandle: null,
    themes:     {},
    rules:      new Map(),                       // handle -> { theme, parts, extraHrefs?, alt? }
    cardReplaces: new Map(),                     // slug   -> { name?, img? }
    pageBackgrounds: new Map(),        // key = selector, value = { repurl, url }
    autoThemes: new Map(),                       // selector -> { integrate, nointegrate, parts }  (setuserstheme)
    globalParts: PARTS.slice(),                  // что применять на не-профильных
    debug: false,                                // подробный лог: Fw.debug(true)
    selectors: {
      profileAvatarLink: '.client-panel__avatar',   // <a> с аватаром в шапке профиля
      banner: '.banner-wrapper .client-bg__cover, .client-top .client-bg__cover, img[alt$="\'s banner"]',
      wallpaper:         'video.wallpaper-wrapper-media',
    },
  };

  /* ---------- утилиты ---------- */
  const isVideo = (u) => /\.(webm|mp4|mov|m4v|ogv)(\?.*)?$/i.test(u);
  const isImage = (u) => {
    if (!u || isVideo(u)) return false;
    return /\.(jpe?g|png|webp|gif|avif|bmp|svg)(\?.*)?$/i.test(u)
        || !/\.\w{2,5}(\?.*)?$/i.test(u);
  };
    /* ---------- сопоставление URL с текущим путём ----------
   *  repurl: '*'  | '/path' | 'https://site/path' | [ ... ]
   *  '*'                     → всегда true
   *  '/users/@192...'        → совпадает с pathname (и его подстраницами)
   *  'https://site/users/…'  → берём только pathname, сравниваем так же
   */
  function urlMatches(repurl, pathname) {
    if (!repurl || repurl === '*') return true;
    const urls = Array.isArray(repurl) ? repurl : [repurl];
    const norm = (u) => {
      if (u === '*') return '*';
      let p = u;
      try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) p = new URL(u).pathname; } catch {}
      if (!p.startsWith('/')) p = '/' + p;
      return p.replace(/\/+$/, '') || '/';
    };
    const cur = pathname.replace(/\/+$/, '') || '/';
    for (const u of urls) {
      const p = norm(u);
      if (p === '*') return true;
      if (cur === p) return true;
      if (p !== '/' && cur.startsWith(p + '/')) return true;  // подстраницы
    }
    return false;
  }
  /* Диагностика (Fw.diag()): observed — сколько мутаций увидел наблюдатель,
   * applies — сколько прогонов прошло, lastApplyMs — длительность прогона.
   * Если applies растёт пропорционально observed без действий пользователя —
   * где-то самокормление наблюдателя, ищем незащищённую запись в DOM. */
  const stats = { applies: 0, observed: 0, lastApplyAt: 0, lastApplyMs: 0 };

  /* Кэш CSS-переменных: пишем в style ТОЛЬКО реальные изменения.
   * Безусловная запись на каждый прогон давала мутации →
   * observer → applyCurrent → мутации — вечный цикл 60 раз/сек. */
  const cssVars = new Map();
  const setVar = (n, u) => {
    if (cssVars.get(n) === u) return;
    cssVars.set(n, u);
    document.documentElement.style.setProperty(`--${n}`, `url("${u}")`);
  };
  const delVar = (n) => {
    if (!cssVars.has(n)) return;
    cssVars.delete(n);
    document.documentElement.style.removeProperty(`--${n}`);
  };

    /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ПРАВИЛ
   *  Для каждого .rule(handle, ...) генерируем CSS, который ловит
   *  этого пользователя в ЛЮБОМ месте документа — профиль, друзья,
   *  чаты, упоминания — и подставляет КОНКРЕТНЫЙ URL из темы.
   * ============================================================ */
  /* Стили правил: пересобираем ТОЛЬКО когда правила менялись.
   * textContent у <style> всегда даёт childList-мутации и сбрасывает
   * весь CSS документа — записывать его каждый прогон нельзя. */
  let ruleStylesDirty = true;
  const invalidateRuleStyles = () => { ruleStylesDirty = true; };
  function syncRuleStyles() {
    if (!ruleStylesDirty) return;
    ruleStylesDirty = false;

    let el = document.getElementById('fw-rule-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-rule-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    for (const [handle, rule] of state.rules) {
      if (handle === state.selfHandle) continue;              // себя не трогаем — у нас --avatar / --avatar-frame
      const theme = state.themes[rule.theme];
      if (!theme) continue;
      const parts = resolveParts(rule.parts, theme);

      // ── Якоря: как узнать пользователя в DOM ──
      //  - относительный href       (/users/late, /users/@late, /conversations/~...)
      //  - полный href              (https://senkuro.me/users/late)
      const hrefs = [
        `/users/${handle}`,
        `/users/@${handle}`,
        ...(rule.extraHrefs || []),
      ];
      const anchors = [];
      for (const h of hrefs) {
        anchors.push(`a[href="${h}"]`);       // точный относительный
        anchors.push(`a[href$="${h}"]`);      // полный URL, оканчивающийся на этот путь
      }

      // ── Аватар ──
      if (parts.includes('avatar') && theme.avatar) {
        const sels = [];
        for (const a of anchors) {
          for (const s of AVATAR_SELECTORS) sels.push(`${a} ${s}`);
        }
        // фолбэк для мест, где ссылка ведёт не на профиль (превью в друзьях на твоём профиле,
        // тултипы, hover-карточки) — ловим по alt == display name
        if (rule.alt) sels.push(`img[alt="${rule.alt}"]`);

        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatar}") !important;\n  object-fit: cover !important;\n}`);
      }

      // ── Рамка ──
      if (parts.includes('avatarFrame') && theme.avatarFrame) {
        const sels = [];
        for (const a of anchors) {
          for (const s of FRAME_SELECTORS) sels.push(`${a} ${s}`);
        }
        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatarFrame}") !important;\n  object-fit: contain !important;\n}`);
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

/*  pageBackground(selector, repurl, url)
 *    repurl: путь | '*' (как в urlMatches) плюс спец-скоуп '@pages' —
 *            ВСЕ не-профильные страницы (главная, каталог, гильдии...).
 *            Профили не затрагиваются — у каждого пользователя своя тема.
 *    url:    ссылка на картинку ИЛИ '@self' — обои своей темы; разрешаются
 *            на каждый прогон, так что смена темы меняет и фон.
 *    Видео в background не положить: '@self' с видео идёт через наш
 *    постоянный слой applyWallpaperVideo (data-fw-wp-active).
 *  Пока фон активен на текущем пути, на <html> стоит атрибут
 *  data-fw-page-bg-active — зацепка для CSS (спрятать видео-обои сайта). */
function applyPageBackgrounds() {
    const pathname = location.pathname;
    const isProfile = /^\/users\/@?[^/?#]+/.test(pathname);
    const isSelfProfile = getContext().kind === 'self';
    let bgVideoUrl = null;
    const selfRule  = state.rules.get(state.selfHandle);
    const selfWallpaper = (selfRule && state.themes[selfRule.theme]?.wallpaper) || null;

    let anyMatch = false;

    for (const [selector, rule] of state.pageBackgrounds) {
        const match = rule.repurl === '@pages' ? !isProfile
                    : urlMatches(rule.repurl, pathname);
        if (match) anyMatch = true;

        // '@self' → обои своей темы. Только на своём профиле:
        // обои не должны расползаться по главной и чатам.
        const url = (rule.url === '@self')
          ? (isSelfProfile ? selfWallpaper : null)
          : rule.url;

        const els = document.querySelectorAll(selector);
        els.forEach(el => {
            if (match && url && !isVideo(url)) {
                // пишем только если нашего фона нет (или SPA его затёр);
                // сравниваем с РАЗРЕШЁННЫМ url — '@self' сам по себе в style не попадает
                if (el.dataset.fwPageBg === '1' && el.style.cssText.includes(url)) return;
                el.style.setProperty(
                    'background',
                    `url("${url}") center / cover no-repeat`,
                    'important'
                );
                el.dataset.fwPageBg = '1';
            } else if (el.hasAttribute('data-fw-page-bg')) {
                el.style.removeProperty('background');
                el.removeAttribute('data-fw-page-bg');
            }
        });

        if (match && url && isVideo(url)) bgVideoUrl = url;
    }

    // зацепка для CSS: прятать родные видео-обои сайта, когда наш фон активен
    const html = document.documentElement;
    if (anyMatch) { if (!html.hasAttribute('data-fw-page-bg-active')) html.setAttribute('data-fw-page-bg-active', ''); }
    else html.removeAttribute('data-fw-page-bg-active');

    return bgVideoUrl;
  }

  /* ── Слой обоев: одно решение на прогон ────────────────────────────
   *  Раньше applyWallpaper() гасил слой, а applyPageBackgrounds() снова
   *  его зажигал — на КАЖДЫЙ applyCurrent. Итог: display:none/block
   *  (и перезагрузка видео) — мигание. Теперь решение принимается один
   *  раз и применяется один раз.                                      */
  function setWallpaperLayer(url) {
    const want = url || null;
    if (want === wpWanted) return;        // ничего не изменилось — не трогаем DOM
    wpWanted = want;
    if (want) applyWallpaperVideo(want);
    else clearWallpaperVideo();
  }

  function clearRuleStyles() {
    const el = document.getElementById('fw-rule-styles');
    if (el) el.textContent = '';
  }
  
      /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ДЛЯ КАРТОЧЕК (replacecards)
   *  repurl задаёт, где применять замену:
   *    '*'                     — везде
   *    '/users/@192...'        — только на этой странице (и её подстраницах)
   *    'https://site/…'        — то же, берётся только pathname
   *    [ '/users/@…', '/cards/…' ] — несколько путей
   *  Если repurl не задан — считается '*' (обратная совместимость).
   * ============================================================ */
  /* Стили карточек: пересборка только при изменении правил
   * или смене пути (repurl скоупит по pathname). */
  let cardStylesDirty = true;
  let cardStylesPath = null;
  function syncCardStyles() {
    const path = location.pathname;
    if (!cardStylesDirty && cardStylesPath === path) return;
    cardStylesDirty = false;
    cardStylesPath = path;

    let el = document.getElementById('fw-card-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-card-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    const pathname = location.pathname;

    for (const [slug, data] of state.cardReplaces) {
      if (!slug) continue;
      if (!urlMatches(data.repurl, pathname)) continue;     // ← скоуп по repurl

      const href    = `/cards/${slug}`;
      const anchors = [`a[href="${href}"]`, `a[href$="${href}"]`];

      // ── Картинка ──
      if (data.img) {
        const sels = anchors.map(a => `${a} img`);
        out.push(`${sels.join(',\n')} {\n  content: url("${data.img}") !important;\n}`);
      }

      // ── Название (только в модалке превью коллекции) ──
      if (data.name) {
        const safeName = String(data.name)
          .replace(/\\/g, '\\\\')
          .replace(/'/g, "\\'");

        const spanSels  = anchors.map(a => `.modal-coll-card__inner ${a} .card-name > span:first-child`);
        const afterSels = spanSels.map(s => `${s}::after`);

        out.push(`${spanSels.join(',\n')} {\n  font-size: 0 !important;\n}`);
        out.push(
          `${afterSels.join(',\n')} {\n` +
          `  font-size: 1.4rem !important;\n` +
          `  content: '${safeName}' !important;\n` +
          `}`
        );
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

  function clearCardStyles() {
    const el = document.getElementById('fw-card-styles');
    if (el) el.textContent = '';
  }

  /* ============================================================
   *  БАННЕР — работаем с ЖИВЫМ элементом сайта, узлы не подменяем
   *
   *  Почему нельзя заменять элемент через replaceWith и
   *  восстанавливать его из outerHTML-снапшота (старый вариант):
   *  SPA держит ссылку на свой узел. После replaceWith он
   *  продолжал обновлять уже удалённый <img>, поэтому его
   *  собственный баннер больше не подставлялся, а снапшот,
   *  снятый на ПРЕДЫДУЩЕЙ странице (твоём профиле), навсегда
   *  оставался в DOM — отсюда «мой баннер и мой alt» на чужих
   *  профилях.
   *
   *  - тема-картинка → меняем только src у живого <img>: при
   *    навигации SPA сам выставит правильные src/alt баннера
   *    нового владельца профиля.
   *  - тема-видео    → живой <img> прячем (display:none), рядом
   *    вставляем свой <video>; узел сайта остаётся в DOM и
   *    продолжает обновляться SPA.
   *  - clearBanner   → убирает только СВОИ элементы, снимает
   *    прячет-маркеры. НИКАКИХ восстановлений из снапшотов.
   * ============================================================ */
  function unhideBannerBase(base) {
    if (!base || !base.dataset.fwBannerHidden) return;
    base.style.display = base.dataset.fwBannerPrevDisplay || '';
    delete base.dataset.fwBannerHidden;
    delete base.dataset.fwBannerPrevDisplay;
  }

  function hideBannerBase(base) {
    if (!base || base.dataset.fwBannerHidden) return;
    base.dataset.fwBannerPrevDisplay = base.style.display || '';
    base.style.display = 'none';
    base.dataset.fwBannerHidden = '1';
    delete base.dataset.fwBannerApplied;
  }

  function clearBanner() {
    delVar('banner');

    // убираем только СВОИ вставленные элементы
    document.querySelectorAll('[data-fw-banner-applied]').forEach(el => {
      if (el.tagName === 'VIDEO' || el.dataset.fwBannerForeign === '1') el.remove();
      else delete el.dataset.fwBannerApplied;    // живой img сайта — только снимаем маркер
    });

    // возвращаем спрятанные нами элементы сайта (src НЕ трогаем —
    // при навигации SPA сам поставит баннер текущей страницы)
    document.querySelectorAll('[data-fw-banner-hidden]').forEach(unhideBannerBase);
  }

  function applyBanner(url) {
    if (!url) return clearBanner();

    const wantVid = isVideo(url);

    // наш след от прошлого применения (может висеть и на живом img сайта)
    let ours = document.querySelector('[data-fw-banner-applied]');
    if (ours && !ours.isConnected) { ours.remove(); ours = null; }

    // Vue мог пересоздать родной баннер (поллинг, перерисовка): новый <img>
    // появляется ВИДИМЫМ, а быстрые пути ниже его не прячут — до медленного
    // прогона (для видео-темы — навсегда) рядом с нашим баннером торчит
    // родной. Прячем «беглецов» сразу; записи идемпотентны и observer
    // (childList) не кормят.
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el === ours || el.dataset.fwBannerHidden) continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      hideBannerBase(el);
    }

    // ── 1. Быстрые пути: тип баннера совпадает с уже установленным ──
    if (ours && wantVid && ours.tagName === 'VIDEO') {
      if (ours.dataset.fwBannerApplied !== url) {
        ours.dataset.fwBannerApplied = url;
        ours.src = url;
        ours.load();
        playWhenReady(ours);
      }
      delVar('banner');
      return;
    }
    if (ours && !wantVid && ours.tagName === 'IMG') {
      // правим ТОЛЬКО src — узел остаётся родным для SPA
      if (ours.getAttribute('src') !== url) ours.setAttribute('src', url);
      if (ours.dataset.fwBannerApplied !== url) ours.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // ── 2. Смена типа / первый запуск ──
    if (ours && (ours.tagName === 'VIDEO' || ours.dataset.fwBannerForeign === '1')) {
      ours.remove();                            // наш старый вставленный элемент
      ours = null;
    }

    // база: спрятанный нами элемент сайта или живой баннер по селектору.
    // СВОИ вставки (integrated-баннер) базой быть не могут: они стоят первыми
    // в .client-top, querySelector находил их раньше живого баннера сайта,
    // видеобаннер вставлялся ВНУТРЬ integrated-блока и удалялся вместе с ним
    // в applyIntegratedBanner — у пользователей со своим фото-баннером
    // видеобаннер так и не появлялся.
    let base = null;
    for (const el of document.querySelectorAll('[data-fw-banner-hidden]')) {
      if (el.isConnected && !el.closest('[data-fw-integrated-banner]')) { base = el; break; }
    }
    if (!base) {
      for (const el of document.querySelectorAll(state.selectors.banner)) {
        if (el.dataset.fwBannerHidden) continue;
        if (el.closest('[data-fw-integrated-banner]')) continue;
        if (el.tagName === 'IMG' || el.tagName === 'VIDEO') { base = el; break; }
      }
    }
    if (!base) return;                          // баннера в DOM нет — нечего менять

    if (wantVid) {
      const v = document.createElement('video');
      if (base.className) v.className = base.className;
      if (base.getAttribute('style')) v.setAttribute('style', base.getAttribute('style'));
      Object.assign(v, { autoplay: true, loop: true, muted: true, playsInline: true, preload: 'auto' });
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.src = url;
      v.dataset.fwBannerApplied = url;
      base.parentNode.insertBefore(v, base.nextSibling);
      v.load();
      playWhenReady(v);
      hideBannerBase(base);                     // прячем, но НЕ удаляем
      delVar('banner');
      return;
    }

    // тема-картинка
    if (base.tagName === 'IMG') {
      unhideBannerBase(base);
      if (base.getAttribute('src') !== url) base.setAttribute('src', url);
      if (base.dataset.fwBannerApplied !== url) base.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // база — видео сайта: прячем его, рядом вставляем свой img
    const im = document.createElement('img');
    if (base.className) im.className = base.className;
    if (base.getAttribute('style')) im.setAttribute('style', base.getAttribute('style'));
    im.src = url;
    im.dataset.fwBannerApplied = url;
    im.dataset.fwBannerForeign = '1';
    base.parentNode.insertBefore(im, base.nextSibling);
    hideBannerBase(base);
    setVar('banner', url);
  }

  /* ============================================================
   *  ОБОИ — image через background: var(--wallpaper);
   *  video — СОБСТВЕННЫЙ постоянный <video>-слой.
   *
   *  Почему не свапать источник у родного
   *  video.wallpaper-wrapper-media (предыдущие варианты):
   *  Vue при каждой навигации пересоздаёт/перепатчит элемент —
   *  наш src сбрасывался, webm грузился заново, и на время
   *  загрузки оставался виден кадр родных обоев → «мигание» при
   *  кликах по nav bar.
   *
   *  Схема теперь: свой <video id="fw-wallpaper-video"> живёт
   *  ПОСТОЯННО (вне Vue) и переживает любые навигации. Показываем
   *  его (атрибут data-fw-wp-active на <html>) только когда кадр
   *  реально готов (loadeddata) — до этого видны родные обои,
   *  «пустого» кадра нет. Родной элемент сайта не трогаем вовсе —
   *  CSS прячет его, пока активен наш слой.
   * ============================================================ */
  function playWhenReady(v) {
    const go = () => { const p = v.play(); if (p && p.catch) p.catch(() => {}); };
    v.addEventListener('loadeddata', go, { once: true });
    setTimeout(go, 2000);                       // если событие уже проскочило
    go();
  }

  const wpLayer = { url: null };
  // ЖЕЛАЕМЫЙ слой обоев на текущий прогон. Меняется только когда меняется
  // решение (тема/фон), а не на каждом applyCurrent.
  let wpWanted = null;

  function ensureFwWpVideo() {
    let v = document.getElementById('fw-wallpaper-video');
    if (v && v.isConnected) return v;
    v = document.createElement('video');
    v.id = 'fw-wallpaper-video';
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('preload', 'auto');
    // ВАЖНО: живёт в <body> ВНЕ Vue-поддерева. Прежняя вставка «рядом с
    // .wallpaper-wrapper» ломала мобильную версию: Vue при перерисовке сносил
    // слой вместе с поддеревом, а applyWallpaperVideo по короткому пути
    // (wpLayer.url совпал) «оживлял» ПУСТОЙ элемент — на <html> висел
    // data-fw-wp-active при отсутствии src у видео (см. LATE_mobile.html).
    (document.body || document.documentElement).appendChild(v);
    return v;
  }

  function showFwWpVideo(v) {
    const html = document.documentElement;
    // setAttribute с тем же значением всё равно даёт мутацию — только переход
    if (!html.hasAttribute('data-fw-wp-active')) html.setAttribute('data-fw-wp-active', '');
    if (v.paused) playWhenReady(v);
  }

  function hideFwWpVideo(v) {
    // removeAttribute отсутствующего атрибута — no-op без мутации
    document.documentElement.removeAttribute('data-fw-wp-active');
    if (v && !v.paused) v.pause();
  }

  function applyWallpaperVideo(url) {
    const v = ensureFwWpVideo();

    // Показываем слой только когда файл реально загружен (loadeddata):
    // до этого видны родные обои сайта, "пустого" кадра нет.
    const show = () => {
      if (wpLayer.url !== url) return;          // пока грузили, тема сменилась
      showFwWpVideo(v);
    };

    // Тот же файл, что уже играет — НЕ перезагружаем: именно это убирает
    // мигание при навигации. Проверяем ИМЕННО src элемента, а не
    // wpLayer.url: wpLayer.url обнуляется в clearWallpaperVideo(), и
    // старая проверка приводила к перезагрузке видео (v.src=...; v.load())
    // на КАЖДЫЙ прогон — чёрный кадр = мигание.
    if (v.getAttribute('src') === url) {
      wpLayer.url = url;
      if (v.readyState >= 2) show();
      else v.addEventListener('loadeddata', show, { once: true });
      return;
    }

    wpLayer.url = url;
    v.addEventListener('loadeddata', show, { once: true });
    v.addEventListener('error', () => {
      if (wpLayer.url === url) console.warn('[fw] wallpaper: не загрузилось', url);
    }, { once: true });
    v.src = url;
    v.load();
  }

  function clearWallpaperVideo() {
    wpLayer.url = null;
    const v = document.getElementById('fw-wallpaper-video');
    if (v) hideFwWpVideo(v);
    // родные обои сайта не трогаем — Vue сам показывает актуальные
  }

  function applyWallpaper(url) {
    // НЕ трогаем видео-слой здесь: его включает/выключает setWallpaperLayer
    // в конце applyCurrent — один раз за прогон, по общему решению.
    if (!url) {
      delVar('wallpaper');
      document.documentElement.removeAttribute('data-wallpaper-kind');
      return;
    }
    if (isImage(url)) {
      if (document.documentElement.dataset.wallpaperKind !== 'image') {
        document.documentElement.dataset.wallpaperKind = 'image';
      }
      setVar('wallpaper', url);
    } else if (isVideo(url)) {
      document.documentElement.removeAttribute('data-wallpaper-kind');
      delVar('wallpaper');
    }
  }

  function clearWallpaper() {
    delVar('wallpaper');
    document.documentElement.removeAttribute('data-wallpaper-kind');
    clearWallpaperVideo();
  }
  
      /* ============================================================
   *  ИНТЕГРИРОВАННЫЙ БАННЕР (theme.integrateBanner === true)
   *  Только для чужих профилей (ctx.kind === 'user').
   *  По контракту: при integrateBanner === true родного баннера
   *  в DOM НЕТ — прятать нечего, ничего не скрываем.
   *
   *  Вставляет в .client-top ПЕРВЫМ элементом:
   *    <div class="banner-wrapper client-bg" data-fw-integrated-banner>
   *      <img src="..." alt="$username's banner" class="client-bg__cover" data-fw-banner>
   *    </div>
   *
   *  Пока активен — на <html> вешается data-fw-integrated-banner-active,
   *  чтобы CSS поправил margin-top у .container--wallpaper.
   * ============================================================ */
  function applyIntegratedBanner(theme, ctx) {
    const top  = document.querySelector('.client-top');
    const html = document.documentElement;

    if (!top) {
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    let el = top.querySelector('[data-fw-integrated-banner]');

    const eligible = ctx && ctx.kind === 'user'
      && theme
      && theme.integrateBanner === true
      && theme.banner
      && isImage(theme.banner);

    if (!eligible) {
      if (el) el.remove();
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    const rule    = state.rules.get(ctx.handle);
    const altText = (rule?.alt || ctx.handle) + "'s banner";

    if (!el) {
      el = document.createElement('div');
      el.className = 'banner-wrapper client-bg';
      el.setAttribute('data-fw-integrated-banner', '');
      el.innerHTML = '<img class="client-bg__cover" data-fw-banner="">';
      top.insertBefore(el, top.firstChild);      // именно первым элементом
    }

    const img = el.querySelector('img');
    if (img) {
      if (img.getAttribute('src') !== theme.banner) img.src = theme.banner;
      if (img.getAttribute('alt') !== altText)     img.alt = altText;
    }

    if (!html.hasAttribute('data-fw-integrated-banner-active')) {
      html.setAttribute('data-fw-integrated-banner-active', '');
    }
  }
  
    /* ============================================================
   *  ЭМОДЗИ-СТАТУС рядом с именем (только на своём профиле)
   *  Вставляет в .client-header > header ВТОРЫМ элементом:
   *    <span class="emoji-status"><img src="..." alt=""></span>
   *  Источник — theme.emoji. Если не задан — не вставляем.
   * ============================================================ */
  function applyEmojiStatus(theme, ctx) {
    const header = document.querySelector('.client-header > header');
    const existing = document.querySelector('[data-fw-emoji]');

    const eligible = ctx && ctx.kind === 'self'
      && theme
      && theme.emoji
      && isImage(theme.emoji);

    if (!eligible) {
      if (existing) existing.remove();
      return;
    }

    if (!header) return;

    let el = existing && existing.closest('.client-header > header') ? existing : null;
    if (!el) {
      el = document.createElement('span');
      el.className = 'emoji-status';
      el.setAttribute('data-fw-emoji', '');
      el.innerHTML = '<img alt="">';

      // вставить вторым элементом: сразу после <h1>, если он есть
      const h1 = header.querySelector('h1');
      if (h1 && h1.nextSibling) header.insertBefore(el, h1.nextSibling);
      else if (h1)               header.appendChild(el);
      else                       header.insertBefore(el, header.firstChild);
    }

    const img = el.querySelector('img');
    if (img && img.getAttribute('src') !== theme.emoji) img.src = theme.emoji;
  }

  /* ============================================================
   *  ПРОФИЛЬ — ищем .client-panel__avatar и его содержимое
   * ============================================================ */
  function findProfileAvatar() {
    const link = document.querySelector(state.selectors.profileAvatarLink);
    if (!link) return null;
    // селектор [alt=] — синтаксическая ошибка (бросает исключение и
    // ломает весь applyCurrent, если .avatar не найден)
    const avatar = link.querySelector('.avatar') || link.querySelector('.avatar-wrapper');
    if (!avatar) return null;
    return {
      link,
      avatar,
      frame:     avatar.querySelector('.avatar-frame img[alt="avatar frame"]'),
      imgAvatar: avatar.querySelector('.avatar-pic img:not([alt="avatar frame"])'),
      wrapper:   avatar.querySelector('.avatar-wrapper'),
    };
  }

  /* Маркер: атрибут стоит РОВНО на owner (или снят со всех при
   * owner = null). removeAttribute отсутствующего — no-op без
   * мутации, setAttribute — только если маркера ещё нет. Так
   * повторный прогон ничего не пишет и не кормит observer. */
  function setMarker(attr, owner) {
    document.querySelectorAll(`[${attr}]`).forEach(el => {
      if (el !== owner) el.removeAttribute(attr);
    });
    if (owner && !owner.hasAttribute(attr)) owner.setAttribute(attr, '');
  }

  function unmarkProfile() {
    setMarker('data-fw-profile', null);
    setMarker('data-fw-avatar', null);
    setMarker('data-fw-avatar-bg', null);
    setMarker('data-fw-frame', null);
    delVar('user-avatar');
    delVar('user-frame');
  }

  function markProfile(theme, parts) {
    const ctx = getContext();
    const active = theme && (ctx.kind === 'user' || ctx.kind === 'self')
      ? findProfileAvatar() : null;
    if (!active) return unmarkProfile();

    const { link, frame, imgAvatar, wrapper } = active;

    setMarker('data-fw-profile', link);

    // аватар: маркер на img, либо (если картинки нет) на wrapper-фолбэк
    if (parts.includes('avatar') && theme.avatar) {
      setVar('user-avatar', theme.avatar);
      setMarker('data-fw-avatar', imgAvatar);
      setMarker('data-fw-avatar-bg', imgAvatar ? null : wrapper);
    } else {
      delVar('user-avatar');
      setMarker('data-fw-avatar', null);
      setMarker('data-fw-avatar-bg', null);
    }

    // рамка
    if (parts.includes('avatarFrame') && theme.avatarFrame) {
      setVar('user-frame', theme.avatarFrame);
      setMarker('data-fw-frame', frame);
    } else {
      delVar('user-frame');
      setMarker('data-fw-frame', null);
    }
  }

  /* ============================================================
   *  КОНТЕКСТ И ПРАВИЛА
   * ============================================================ */
  /* Разделы сайта, у которых СВОЯ обложка в шапке: туда СВОЙ баннер
   * пользователя не ставим — гильдии всегда несут свой баннер/логотип.
   * На этих страницах тема работает только для обоев и аватарки.
   * Появятся другие такие разделы (ивенты, кланы...) — добавить regex в список. */
  const BANNER_OWNER_PATHS = [
    /^\/guilds(\/|$)/,
  ];

  function getContext() {
    const path = location.pathname;
    const m = path.match(/^\/users\/@?([^/?#]+)/);
    if (m) {
      const handle = decodeURIComponent(m[1]);
      if (state.selfHandle && handle === state.selfHandle) return { kind: 'self', handle };
      return { kind: 'user', handle };
    }
    if (BANNER_OWNER_PATHS.some(re => re.test(path))) return { kind: 'page', ownsBanner: true };
    return { kind: 'page' };
  }

  function resolveParts(spec, theme) {
    if (!theme) return [];
    if (spec == null) spec = 'all';
    const list = typeof spec === 'string'
      ? (PRESETS[spec] ?? [spec])
      : Array.isArray(spec) ? spec : [];
    return list.filter(p => theme[p]);
  }

  /* ============================================================
   *  АВТОТЕМА ПО СОДЕРЖИМОМУ ПРОФИЛЯ (setuserstheme)
   *  Если на странице профиля найден selector:
   *    - у владельца НЕТ своего баннера → тема cfg.integrate
   *      (наш баннер интегрируется в страницу);
   *    - свой баннер ЕСТЬ → тема cfg.nointegrate (не интегрируется).
   *  Работает только на чужих профилях БЕЗ правила .rule/.ruleset
   *  (явные правила всегда имеют приоритет).
   * ============================================================ */
  function profileHasOwnBanner() {
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;   // наша вставка — не «свой»
      return true;    // любой родной баннер сайта, даже спрятанный нами ранее
    }
    return false;
  }

  function resolveAutoTheme() {
    if (!state.autoThemes.size) return null;
    for (const [selector, cfg] of state.autoThemes) {
      if (!document.querySelector(selector)) continue;         // маркера нет — мимо
      const name  = profileHasOwnBanner() ? cfg.nointegrate : cfg.integrate;
      const theme = name ? state.themes[name] : null;
      return theme ? { theme, parts: cfg.parts } : null;
    }
    return null;
  }

    function applyCurrent() {
    const t0 = performance.now();
    stats.applies++;
    stats.lastApplyAt = Date.now();

    // 0) Пересобрать CSS правил — тогда «чужие» темы работают везде
    syncRuleStyles();
    syncCardStyles();

    const ctx = getContext();
    const selfRule  = state.rules.get(state.selfHandle);
    const selfTheme = selfRule && state.themes[selfRule.theme];

    // 1) Своя мини-аватарка в навбаре — везде
    if (selfTheme) {
      if (selfTheme.avatar)      setVar('avatar', selfTheme.avatar);
      if (selfTheme.avatarFrame) setVar('avatar-frame', selfTheme.avatarFrame);
    }

    // 2) Тема для текущей страницы
    let pageTheme = null;
    let pageParts = [];

    if (ctx.kind === 'page') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? state.globalParts.filter(p => selfTheme[p]) : [];
      // ОБОИ — только в своём профиле. Иначе слой #fw-wallpaper-video
      // (fixed, inset:0) перекрывал обои на главной, в чатах и везде.
      pageParts = pageParts.filter(p => p !== 'wallpaper');
      // Гильдии и другие разделы со своей обложкой: часть 'banner' выпадает,
      // чтобы наш баннер не подменял их собственный. applyBanner(null) при
      // этом заодно чистит маркеры старой версии, если она успела
      // подменить баннер гильдии до обновления.
      if (ctx.ownsBanner) pageParts = pageParts.filter(p => p !== 'banner');
    } else if (ctx.kind === 'self') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? resolveParts(selfRule.parts, selfTheme) : [];
    } else {
      const rule = state.rules.get(ctx.handle);
      pageTheme = rule && state.themes[rule.theme];
      if (pageTheme) {
        pageParts = resolveParts(rule.parts, pageTheme);
        // чужие профили: обои темы НЕ применяем (только аватар/рамка/баннер)
        pageParts = pageParts.filter(p => p !== 'wallpaper');
      } else {
        // setuserstheme: автотема по содержимому профиля (нижний приоритет)
        const auto = resolveAutoTheme();
        if (auto) {
          pageTheme = auto.theme;
          pageParts = resolveParts(auto.parts, pageTheme).filter(p => p !== 'wallpaper');
        }
      }
    }

    // 3) Решаем, идём ли через «интегрированный баннер» (только для чужих профилей)
    const useIntegrated = ctx.kind === 'user'
      && pageTheme?.integrateBanner === true
      && pageTheme.banner
      && isImage(pageTheme.banner);

    // 4) Интегрированный баннер — СНАЧАЛА вставка/удаление. Если убрать его
    //    после applyBanner, его <img> успевает перехватить выбор базы и
    //    видеобаннер вставляется внутрь integrated-блока, а затем удаляется
    //    вместе с ним (см. applyBanner).
    applyIntegratedBanner(useIntegrated ? pageTheme : null, ctx);

    // 5) Баннер и обои
    //    Если интегрированный — обычный механизм (--banner / видео-свап) не трогаем
    applyBanner(useIntegrated
      ? null
      : (pageParts.includes('banner') && pageTheme?.banner ? pageTheme.banner : null));

    // ОБОИ темы: только в своём профиле (см. фильтр pageParts выше)
    const themeWallpaper = (pageParts.includes('wallpaper') && pageTheme?.wallpaper)
      ? pageTheme.wallpaper : null;
    applyWallpaper(themeWallpaper);

    // 6) Маркеры профиля
    if (ctx.kind === 'self' || ctx.kind === 'user') {
      markProfile(pageTheme, pageParts);
    } else {
      unmarkProfile();
    }
    // 7) Эмодзи-статус рядом с именем (только self)
    applyEmojiStatus(ctx.kind === 'self' ? selfTheme : null, ctx);

    // 8) Фоны страниц (pageBackground) — строго ПОСЛЕ applyWallpaper: иначе
    //    на не-профильных страницах clearWallpaper() от applyWallpaper(null)
    //    гасил '@self'-видео-слой, только что включённый фоном страницы.
    const bgVideo = applyPageBackgrounds();

    // Слой обоев: фон страницы важнее темы, но решение — одно на прогон
    setWallpaperLayer(bgVideo || (isVideo(themeWallpaper) ? themeWallpaper : null));

    stats.lastApplyMs = Math.round(performance.now() - t0);
    if (state.debug) {
      console.log('[fw] apply', ctx.kind + (ctx.handle ? ':' + ctx.handle : ''),
        '| banner:', (ctx.kind === 'page' && ctx.ownsBanner) ? 'guild — свой'
                  : (pageParts.includes('banner') && pageTheme?.banner ? 'тема' : '—'),
        '| wallpaper:', pageParts.includes('wallpaper') && pageTheme?.wallpaper ? 'тема' : '—',
        '| pageBg:', state.pageBackgrounds.size ? 'on' : 'off',
        '| ' + stats.lastApplyMs + 'ms');
    }
  }

  /* ============================================================
   *  РЕАКТИВНОСТЬ
   * ============================================================ */
  let lastUrl = location.href;
  let rafId = 0;

  function scheduleApply() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; applyCurrent(); });
  }

  function onMaybeNavigate() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      scheduleApply();
    }
  }

  // Navigation API — pushState / back / forward в современных SPA
  if (globalThis.navigation?.addEventListener) {
    navigation.addEventListener('navigatesuccess', () => {
      lastUrl = location.href;
      scheduleApply();
    });
  }
  window.addEventListener('popstate', onMaybeNavigate);

  // DOM-мутации — перерисовки SPA + смена URL вместе с ними
  const obs = new MutationObserver(() => {
    stats.observed++;
    onMaybeNavigate();
    scheduleApply();
  });
  const startObs = () => obs.observe(document.body, { childList: true, subtree: true });
  if (document.body) startObs();
  else document.addEventListener('DOMContentLoaded', startObs, { once: true });

  // Страховка: раз в секунду проверяем URL (для навигаций без DOM-мутаций)
  setInterval(onMaybeNavigate, 1000);

  scheduleApply();

  /* ============================================================
   *  ПУБЛИЧНОЕ API
   * ============================================================ */
  return {
    /* темы */
    addTheme(name, data) { state.themes[name] = data; invalidateRuleStyles(); scheduleApply(); return this; },
    registerThemes(map)  {
			Object.assign(state.themes, map);
			invalidateRuleStyles();
			scheduleApply();
			return this;
		},
    removeTheme(name)    { delete state.themes[name]; invalidateRuleStyles(); scheduleApply(); return this; },

    /* кто я */
    setSelf(handle) { state.selfHandle = handle; invalidateRuleStyles(); scheduleApply(); return this; },

    /* своя тема */
    selfTheme(name, parts = 'all') {
      if (!state.selfHandle) { console.warn('[fw] setSelf first'); return this; }
      state.rules.set(state.selfHandle, { theme: name, parts });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* правила для других
     * rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null)
     *  extraHrefs — дополнительные href (напр. /conversations/~ID), где узнавать пользователя
     *  alt        — display name для мест, где ссылка ведёт не на профиль (превью в друзьях)
     */
    rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null) {
      if (themeName == null) state.rules.delete(handle);
      else state.rules.set(handle, { theme: themeName, parts, extraHrefs, alt });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },
    removeRule(handle) { state.rules.delete(handle); invalidateRuleStyles(); scheduleApply(); return this; },

    /* ── ПАКЕТ ПРАВИЛ: одна тема на несколько пользователей ──
     * Было:  .rule('shiruho','adept','all',[],'Zarnoe')
     *        .rule('negezor','adept','all',[],'Negezor') …
     * Стало: .ruleset('adept','all',{ shiruho:'Zarnoe', negezor:'Negezor', … })
     *   map: handle → alt (display name для img[alt="…"]) | null |
     *        { alt, extraHrefs }
     *   .ruleset(null, parts, {…}) — удалить правила перечисленных handle
     */
    ruleset(themeName, parts = 'all', map = {}) {
      for (const [handle, v] of Object.entries(map || {})) {
        if (themeName == null) { state.rules.delete(handle); continue; }
        const alt   = (v && typeof v === 'object') ? (v.alt ?? null) : (v ?? null);
        const extra = (v && typeof v === 'object') ? (v.extraHrefs ?? []) : [];
        state.rules.set(handle, { theme: themeName, parts, extraHrefs: extra, alt });
      }
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* ── АВТОТЕМА ПО ПРОФИЛЮ ──
     * setuserstheme({ integrate: 'podsos', noinegrate: 'podsos_no_banner' },
     *               'all', '.client-header__ver')
     * На чужом профиле, у которого НЕТ темы через .rule/.ruleset:
     *   - селектор найден и своего баннера нет → тема integrate
     *     (наш баннер интегрируется в страницу);
     *   - селектор найден и свой баннер есть → тема noinegrate
     *     (не интегрируется, баннер подменяется обычным механизмом).
     * Ключи: integrate — обязателен, noinegrate (или nointegrate) — нет.
     * Сброс: .setuserstheme(null, null, '.client-header__ver')
     */
    setuserstheme(themes, parts = 'all', selector = null) {
      if (!selector) { console.warn('[fw] setuserstheme: нужен selector'); return this; }
      if (!themes) { state.autoThemes.delete(selector); scheduleApply(); return this; }
      state.autoThemes.set(selector, {
        integrate:   themes.integrate   ?? null,
        nointegrate: themes.noinegrate ?? themes.nointegrate ?? null,
        parts,
      });
      scheduleApply();
      return this;
    },
    
    /* ── фоны отдельных страниц ──
		 * pageBackground(selector, repurl, url)
		 *  selector — CSS-селектор элемента (например '.wrapper')
		 *  repurl   — где применять: '*' | '@pages' | '/conversations' | [ '/a', '/b' ]
		 *  url      — ссылка на картинку, либо '@self' — обои своей темы
		 *  Чтобы убрать: pageBackground('.wrapper')  без url
		 */
		pageBackground(selector, repurl, url) {
		    if (!url) state.pageBackgrounds.delete(selector);
		    else state.pageBackgrounds.set(selector, { repurl, url });
		    applyPageBackgrounds();
		    return this;
		},
    
    /* ── подмена карточек ──
     * replacecards({ 'slug': { name?, img? }, ... })
     *  - мерж: добавляет/обновляет указанные slug'и, остальные не трогает
     *  - если передать null — очистить всё
     *  - у slug можно сбросить одной карточки через replacecards({ 'slug': null })
     */
    replacecards(map) {
      if (!map || typeof map !== 'object') {
        state.cardReplaces.clear();
      } else {
        for (const [slug, data] of Object.entries(map)) {
          if (data == null) state.cardReplaces.delete(slug);
          else state.cardReplaces.set(slug, { ...data });
        }
      }
      cardStylesDirty = true;
      syncCardStyles();
      return this;
    },
    removeCard(slug) { state.cardReplaces.delete(slug); cardStylesDirty = true; syncCardStyles(); return this; },
    clearCards()     { state.cardReplaces.clear(); cardStylesDirty = true; syncCardStyles(); return this; },

    /* что применять на не-профильных страницах */
    globalParts(parts) { state.globalParts = parts; scheduleApply(); return this; },

    /* селекторы */
    selectors(sel) { Object.assign(state.selectors, sel); scheduleApply(); return this; },

    /* диагностика мерцания/циклов: смотри applies vs observed и lastApplyMs */
    diag() {
      return {
        ...stats,
        url: location.href,
        rules: state.rules.size,
        themes: Object.keys(state.themes).length,
        pageBackgrounds: [...state.pageBackgrounds.entries()],
        cssVars: [...cssVars.keys()],
        wpLayerUrl: wpLayer.url,
      };
    },
    /* подробный лог каждого прогона в консоль */
    debug(on = true) { state.debug = !!on; scheduleApply(); return this; },

    /* ручное применение */
    apply: applyCurrent,

    /* полный сброс всего, что мы навесили */
    reset() {
      delVar('avatar'); delVar('avatar-frame');
      clearBanner(); clearWallpaper(); unmarkProfile();
      state.pageBackgrounds.clear();

      document.querySelectorAll('[data-fw-integrated-banner]').forEach(el => el.remove());
      document.documentElement.removeAttribute('data-fw-integrated-banner-active');

      document.querySelectorAll('[data-fw-emoji]').forEach(el => el.remove());   // ← новая

      state.rules.clear();          clearRuleStyles();
      state.autoThemes.clear();
      state.cardReplaces.clear();   clearCardStyles();
    },

    /* диагностика */
    getContext,
    inspect: () => ({
      selfHandle: state.selfHandle,
      themeNames: Object.keys(state.themes),
      rules: [...state.rules.entries()].map(([h, r]) => ({ handle: h, ...r })),
      globalParts: state.globalParts,
      autoThemes: [...state.autoThemes.entries()].map(([sel, c]) => ({ selector: sel, ...c })),
      context: getContext(),
      markers: {
        profile:  document.querySelectorAll('[data-fw-profile]').length,
        avatar:   document.querySelectorAll('[data-fw-avatar]').length,
        avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
        frame:    document.querySelectorAll('[data-fw-frame]').length,
        banner:   document.querySelectorAll('[data-fw-banner]').length,
        pageBg:   document.querySelectorAll('[data-fw-page-bg]').length,
      },
      ruleStyles: (document.getElementById('fw-rule-styles')?.textContent || '').slice(0, 400),
      vars: {
        avatar:     getComputedStyle(document.documentElement).getPropertyValue('--avatar').slice(0, 40),
        avatarFrame:getComputedStyle(document.documentElement).getPropertyValue('--avatar-frame').slice(0, 40),
        banner:     getComputedStyle(document.documentElement).getPropertyValue('--banner').slice(0, 40),
        wallpaper:  getComputedStyle(document.documentElement).getPropertyValue('--wallpaper').slice(0, 40),
        userAvatar: getComputedStyle(document.documentElement).getPropertyValue('--user-avatar').slice(0, 40),
        userFrame:  getComputedStyle(document.documentElement).getPropertyValue('--user-frame').slice(0, 40),
      },
    }),
    diagnose() {
      const found = findProfileAvatar();
      return {
        ctx: getContext(),
        found: {
          link:      !!found,
          frame:     !!found?.frame,
          imgAvatar: !!found?.imgAvatar,
          wrapper:   !!found?.wrapper,
        },
        markers: {
          profile:  document.querySelectorAll('[data-fw-profile]').length,
          avatar:   document.querySelectorAll('[data-fw-avatar]').length,
          avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
          frame:    document.querySelectorAll('[data-fw-frame]').length,
        },
        ruleStyles: document.getElementById('fw-rule-styles')?.textContent || '',
      };
    },
  };
})();

/* Экспорт Fw в страницу: без этого Fw.diag()/Fw.reset()/Fw.debug() недоступны
 * из консоли DevTools — в песочнице Tampermonkey top-level const странице
 * не виден. unsafeWindow — реальное окно страницы; при @grant none или прямой
 * вставке скрипта это просто window. При дубле-запуске не перезаписываем
 * экспорт работающего экземпляра. */
try {
  if (!Fw.__duplicate) {
    const __target = (typeof unsafeWindow !== 'undefined') ? unsafeWindow
                   : (typeof window !== 'undefined' ? window : globalThis);
    __target.Fw = Fw;
  }
} catch (e) { /* не экспортировалось — сниппет диагностики сообщит об этом */ }

/* ============================================================
 *  THEMES
 * ============================================================ */
const THEMES_DATA = {
  main: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/379/4b14b05c6a5bbd2dedac114a527001ffef2fd9ad.webp',
    banner:      'https://mirai.senkuro.net/collectibles/41/58dfe0c91fd90edf2ae193cd84de1b7f69950273_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/56/023237e6c293d942cec4a8de2261f809bbd686a9_1920.webm',
    integrateBanner: false,
  },
  shrek: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/399/8af1120d3999d3208acd60c8c35cff2cbbab1a93.webp',
    banner:      'https://mirai.senkuro.net/collectibles/354/e5daf506564fe845d7cb1d6902e0891357ba4c35.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/279/420d51c41e20b869ee0fb7eb13cc082fbc4c13c1_1920.webm',
    integrateBanner: false,
  },
  cute_violet: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/411/5b3eeb6cac4de2e462c27c9042dc4fc33a250d11.webp',
    banner:      'https://mirai.senkuro.net/collectibles/353/e75d9d6492dda57839e7f1e81c15f3cdf0ba476c.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/290/29d778ff773cd9d6072144a8f9500f63133cf545_1920.webm',
    integrateBanner: false,
  },
  spiderman: {
    avatar:      'https://mirai.senkuro.net/collectibles/327/f8508b64f54835a7abdbd4730e466a3d59898f1e.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/440/1de53f9985b1308b55aef1a6f01cdb567fc839f4.webp',
    banner:      'https://mirai.senkuro.net/collectibles/299/256a4b7a95e2601d55021fbb9817801620d33af2_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/280/c363fa90dd0cb6eed7806124b3ab4bc3d46a6c6c_1920.webm',
    integrateBanner: false,
  },
  red: {
    avatar:      'https://i.pinimg.com/736x/25/ba/67/25ba678ba36a74bdc0d99b1ab81717df.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=e19bb859e4c75ea3ab2f2d64b0273534_l-8196710-images-thumbs&n=13',
    wallpaper:   'https://i.pinimg.com/originals/8d/b5/81/8db5811d5e570b00441fbe14484538ad.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  jane_doe: {
    avatar:      'https://mirai.senkuro.net/collectibles/185/feeb08d3018478556b351e0703e5a4d60dabe34b.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	jane_doe_full: {
    avatar:      'https://mirai.senkuro.net/collectibles/218/4841a26bb670062381e2f32c8db6f42f9b49ad20.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hot_vampire: {
    avatar:      'https://i.pinimg.com/236x/1c/0a/96/1c0a962a38fe640f2bf8b9100808dd79.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://sun9-45.vkuserphoto.ru/s/v1/ig2/YwpuljJQjxSlNrWl6IfZUVDdVOkPtAFnuzFxUcZA6kDsSzpcjqyPIBp-B-J3whYh3Yh2obpIsN8Zody5LtEpgNjB.jpg?as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x304,640x360,720x405,1080x607,1280x720,1440x810,2560x1440&cs=2560x0&from=bu&quality=95',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  violet_hacker: {
    avatar:      'https://cdn.fastcup.net/logos/teams/182994_89fn07do0.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/238/6c53efbf1c258418a1a131cf37dce1ade65fed20.webp',
    banner:      'https://yandex-images.clstorage.net/JT50K1Z86/3e67452znL/xRrlrbPnwPdb6SBpo8ZkrBktV7BZ7H1gkSd59JK0SmNeBIgHr_4p_C1721_NoydCiJ4y0z7Ia1PhMteAdtkin4VMpv_zuYf3Xv1rY-_caLwMYUrzQ_4lbKccBdC2imMEJCb4fOD5cfstN8cY3sQeBrCxSrcP8Q404xKzlFW7XMzBLcW4tNeJzkb2QXS70mqPOUddhXS6dRmrGh3VgZRnOwUDy2Lf9n36DBuoDePTF3a4snOtDf45Luk6jJZ1vHzo0RHJo5HClPhpz01Cj8p5rxFIcqBqkHIZuic287GlRjAmMeBj8N9v-SkjoBLi9yJ8p6t5lzTSEQzgAqCbY5tk-vsN-aSjwqjjUu5lQLv7WqUwbmG9e5pOHqAHHfujrGsMAgbBXtTvUekFC70P5_MWaoyObpI-zhUv_BK3vFaCZe3lCumvqN-7yVP8b0SM7mmeG0hcgUOFUjyAAS3iuJZOGQggyGP17GX0Gw24HMTOLFWfjGixEsY0LsIrl7RUmX3a2DbVoLDYh-tX8ntAj8xlijhEfpt9lVomkAstxqe6eDkVMcle__t9yQk2pyTAyTZlja9FqzLFMBflFoiQQqVl8uAX2qCo9Z7KRdF3fqDbVL8sdHCcR5pANI0iCPytoEUOOSn-R-n6bd4dJJk52fgKX5K4VoEIzxQC6z6xi0KiWP7SOd-ZmNO721rDYH6Xx0mTCWhUk1qBfCizMjTroL5WER4k3GTp-VLaJiKkEuHsLV6ugnOCBOcAKdUgr7RJulL53TfbtbbxpspJ93lYkt5VrTFSUbZjtHsmry8n3Z2lTzMOKOVl7vpH2iY6oDvk1wxnhLNKqSzqKDjoAYScQJ5O0Ng524O09ojwfMhBdaTQZIY5dFeNb5N8Bqs6NMGRjWI7DiT2ZffobvU5P7Er7dkXU6u5ZpIZ_TgP4BSPvXGtWf_5C9uJt8W92Gj-S0Gr7HCvKlBQgmiMXRKJIgHXhr8',
    wallpaper:   'https://sun9-72.vkuserphoto.ru/s/v1/ig2/YudmsCE7o96dpDoigkDQdRPM50cOSJD8lr74r23C_ySlDD8aaxErH7QR56dLLUxZRrpOLPQEpYKlVWhg0Znh3bUQ.jpg?quality=95&as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x303,640x360,720x405,1080x607,1280x719,1440x809,1600x899&from=bu&u=tRa_Lf5eH2FnxG_6Ae2WePI8-YpLHF7hhFvsIdszVuE&cs=1600x0',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://i.pinimg.com/474x/4f/00/f9/4f00f9b2fc9a95033b63c58c8c601ee9.jpg',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you2: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=3bf7f10099aa804db24712799729a15f_l-5888104-images-thumbs&n=13',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	violet_zlo: {
    avatar:      'https://mirai.senkuro.net/collectibles/427/af1b29d1876d810f8f8f5312c65eadafeb4928d3.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://images.live.vkvideo.ru/user/18551177/avatar?change_time=1699108735',
    wallpaper:   'https://mirai.senkuro.net/collectibles/290/29d778ff773cd9d6072144a8f9500f63133cf545_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hellowin: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/438/4614c138ffdf3c52ac3e179437c466cd2f640b9a.webp',
    banner:      'https://mirai.senkuro.net/collectibles/444/683c6f037bbe64ae0a6eafb150584161970b7c19.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/53/8bddbafc1c5bfdfbb77eb478df6a08651800b34e_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  neon: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/247/c641a61d87dd84cdeeced56708c0fd12d13eb034.webp',
    banner:      'https://mirai.senkuro.net/collectibles/67/0d65707807cc90c3cc3ef093dcf56df4c88c7068_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/2/4e25fec55be964d04633e724db6bb317cefc2c1b_1920.webm',
    integrateBanner: false,
  },
  white: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/96/05c78024f1d1d28d9f57160baaadcd0deb90b08b.webp',
    banner:      'https://mirai.senkuro.net/collectibles/351/c8bca7aaa99b514bbc86423708a9d9c6113b5d24.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/64/79e730b65d617b74722ce0d52189523eebb2fc72_1920.webm',
    integrateBanner: false,
  },
  late: {
    avatar:      'https://mirai.senkuro.net/collectibles/106/3069871afd450aaf002ab641d3012d9a0b962b9f.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/52/2c3de258e816f9b97afe217c5d2cfd15ad9135ea_1920.webm',
    integrateBanner: true,
  },
	adept: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: true,
  },
	adept_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: false,
  },
	podsos: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: true,
  },
	podsos_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: false,
  },
};

/*
Забаненные:
brutal_dick (предположительно стал: yakuza)
*/

/* ============================================================
 *  BOOTSTRAP 
 * ============================================================ */
Fw
  .registerThemes(THEMES_DATA)
  .setSelf('192400650171074054')
  .selfTheme('violet_zlo', 'all')
  .globalParts(['avatar', 'avatarFrame', 'banner', 'wallpaper'])
	.rule('late', 'late', 'all', [], 'LATE')
	.ruleset('adept', 'all', {
    shiruho: 'Zarnoe',
    negezor: 'Negezor',
    phantom: 'Phantom',
	})
	.ruleset('adept_no_banner', 'all', {
    deeaz: '𝗗𝗲𝗲𝗮𝗭',
    senkurosama: 'Senkuro Sama',
	})
  .replacecards({
    'baiafw-hayes-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/4db778cc4de6de8ccd86cce7fb782f23bdf08e3c.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'trk-nine-tailed-fox-c': {
    	name: 'Агнес Тахеон',
      img:  'https://mirai.senkuro.net/cards/characters/55436693130678819/99e669d6cb7420789839b5efec0bbd7a48cb1b1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-wangnan-ja-b': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/21a6762475072975524e9cc7956f7e8933e22133.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'te-j-raosa-d': {
    	name: 'Хан Суён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/043d2e5c02830b8573e8db5fb2fd50274ebf8d4f.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'am-rezef-hill-b': {
    	name: 'Риас Гремори',
      img:  'https://mirai.senkuro.net/cards/characters/55436689297084963/89adb699cd831745738174d255800746a4f28f18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tp-ja-hyun-a': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/3d06fe45bb4ff87c4ad06a142e263dea6a9502ab.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-raora-panthera-c': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/e27a44c8d60ed7d85e565bd4a15f389445e05cbc.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-shio-howl-d': {
    	name: 'Эллис фон Атараксия',
      img:  'https://mirai.senkuro.net/cards/characters/46793276925169814/7801fce80ce86bb8b13c37cbba8ab4e05f9d14ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dfd-chris-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/db040c50deb8c01c144a94f1075a5455aac6c2b4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'bumgd-shickler-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/8e83ee5a15c0af82920489b58ad24bd880beafb2.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tl-jeongyu-yoo-d': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/279e34b6c64dc406b8a3d30a670bd2e6b2f75eb6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'jbh-rudiger-winterwald-d': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/67795aa50e4b119e272a2580a8547a65dc49efc0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'hnr-sheska-f': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/5acb707c3c6a892f407722a77c679c7d970fe116.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'eisnw-raffael-de-baldassar-c': {
    	name: 'Мусаши',
      img:  'https://mirai.senkuro.net/cards/characters/59342567149461309/7811bf80a36728a503159b69ff066c4594985300.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmtba-enzy-d': {
    	name: 'Мио Хаймия',
      img:  'https://mirai.senkuro.net/cards/characters/209339415225452039/17d35f23cb8db509a50b0237f491b7962379898e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-yorktown-d': {
    	name: 'Тэль',
      img:  'https://mirai.senkuro.net/cards/characters/82559199631961622/545e3f347baae35530601576418d4d72e264e172.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gmt-cheongsu-d': {
    	name: 'Син Хэ Ин',
      img:  'https://mirai.senkuro.net/cards/characters/169041903982038238/f8f0ab983e6d274885f2b8baac9e475475a3ad92.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'nng-jihyuk-yoo-d': {
    	name: 'Химико Тога',
      img:  'https://mirai.senkuro.net/cards/characters/52663565831697143/7fc01dc14c765049f5d25827646ef8e9cca848c5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'uebej-layla-llewellyn-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/bb4773aad7c05417ee841f1e2da2b02779090275.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sg-hansol-pi-f': {
    	name: 'Хомура Акэми',
      img:  'https://mirai.senkuro.net/cards/characters/46789289417134230/bf423530740ae07772f60a567ebeef3f1afd9fda.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbctma-ellen-artorius-d': {
    	name: 'Сильфиетта',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542137891/a801904f78abd87665deec664e8c59504cf4ee7d.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-air-shakur-d': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/be0d54bc052e13714d445f436e29ab208e7eed18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tdral-diavel-f': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/d178177a7c3d0b61ee7b164d2b9c488d178a46c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tlisbam-claude-dian-bister-f': {
    	name: 'Ютия Блудиа',
      img:  'https://mirai.senkuro.net/cards/characters/211368776854160903/236e82a7e3cecf7e17b321bfbf659353908ba4f7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbnw-ha-ru-f': {
    	name: 'О Кан У',
      img:  'https://mirai.senkuro.net/cards/characters/72620113135726102/5698d6ebab3eb0b267946e1afbf570b197e2e7a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ygstm-nadrika-f': {
    	name: 'Таня Дегуршафф',
      img:  'https://mirai.senkuro.net/cards/characters/55436691348820515/433807ddef1c4d543cf98ce1a0ddfef6295457b7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'l-yeonwoo-kim-d': {
    	name: 'Киётака Аянокоджи',
      img:  'https://mirai.senkuro.net/cards/characters/53314972817591898/b02ac84e5526db661ef96d8e62a441988e35fcd5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-maruzensky-f': {
    	name: 'Крул Цепеш',
      img:  'https://mirai.senkuro.net/cards/characters/46790528330649750/d6e94d4358912093d1168b5d5f041e751a2f5460.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-nekomata-okayu-9tif-f': {
    	name: 'Резе',
      img:  'https://mirai.senkuro.net/cards/characters/46792334632833174/30aec93579edd00206f075678bd584251df9ff73.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gi-barbara-d': {
    	name: 'Хитори Гото',
      img:  'https://mirai.senkuro.net/cards/characters/55436693270598179/a5ba98c8c139948d53c47c8b35289cbd150beac7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-bismarck-d': {
    	name: 'Юмэко Джабами',
      img:  'https://mirai.senkuro.net/cards/characters/46790780425097366/10fa1d252f14418a1c18545001abb9e72828a255.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'vs-tae-ho-lee-c': {
    	name: 'Роберт Эдвард О. Спидвагон',
      img:  'https://mirai.senkuro.net/cards/characters/52660752946885367/7a3cceed55f80606da57cb1f4d9e1067642858c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dg-sitri-f': {
    	name: 'Лэйн Ивакура',
      img:  'https://mirai.senkuro.net/cards/characters/55436687587775011/e779606ba9724df29337e75906d75d4402d6f399.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tb-sae-hie-f': {
    	name: 'Пэк Сахон',
      img:  'https://mirai.senkuro.net/cards/characters/241229685910947382/81f6519077b309d72ba69fb5231218d1711cf7e0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tgd-ira-choi-f': {
    	name: 'Ким Едам',
      img:  'https://mirai.senkuro.net/cards/characters/252391249468868097/ce567a3495343a76f230473b4831afdad9fd7d65.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-gawr-gura-f': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/fa650edb69f206318d0197dba44abcfb54dd4f13.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'mis-mino-han-f': {
    	name: 'Хан Су Ён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/b071f4ba4b31d11ec8e0f00e9fb43d37011f4e1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ikaap-park-sihoo-f': {
    	name: 'Юрнет Сид',
      img:  'https://mirai.senkuro.net/cards/characters/82559198474333718/489ee7a1cca64b68b709180b45b7e91c7be2c633.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ar-yon-ran-seo-f': {
    	name: 'Ая Сямэймару',
      img:  'https://mirai.senkuro.net/cards/characters/54589345616632632/19693eeeeb497e3ee66d2347e6e1248890c1a387.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sr-mihui-yang-f': {
    	name: 'Шикибу Мурасаки',
      img:  'https://mirai.senkuro.net/cards/characters/102883845497424482/72b6d146727d1502b648af89d640bc6ae3b52e09.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-vincente-f': {
    	name: 'Вира',
      img:  'https://mirai.senkuro.net/cards/characters/247576421898717794/496200dc40ca9750fa1897f1ff6769e99c7a1b00.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    
    // Осколки:
    'sna-terryl-rihan-c': {
    	name: 'Сваллоу',
      img:  'https://mirai.senkuro.net/cards/characters/200207253410694713/d809acf2a8f9e3971e11758500f2f73d37f55c99.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-licia-shelman-d': {
    	name: 'Маганэ Чикуджоин',
      img:  'https://mirai.senkuro.net/cards/characters/55436691738366499/4bb71ebe101807830a3a8164ee4015c11676a436.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'lotnb-ha-seol-eun-a': {
    	name: 'Шираками Фубуки',
      img:  'https://mirai.senkuro.net/cards/characters/55436692835766819/d188a9bdfa4fea3447fb3242f98ac005545ec1d6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'egh-fjord-barrat-d': {
    	name: 'Макима',
      img:  'https://mirai.senkuro.net/cards/characters/46792326596546710/81c62ad7b695cff885b041b1e65bd6bde92cfb98.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'fc3-ba-ram-gi-c': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/567d159cdd7057848b530815b8a95b9bb8035a88.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'smn-t-bone-d': {
    	name: 'Рёмен Сукуна',
      img:  'https://mirai.senkuro.net/cards/characters/46792054151336086/b00e50c2c4113566563d383444d6f95a4a7779b3.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'wb-min-woo-yoon-d': {
    	name: 'Зеро Ту',
      img:  'https://mirai.senkuro.net/cards/characters/46791893375275158/c1b74963b1d6904147f1d297b464b8354c98a9ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-taihou-d': {
    	name: 'Велкист',
      img:  'https://mirai.senkuro.net/cards/characters/238765471577425455/8e23efbe190eb9fb881f9b41847348cbaab840dd.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ych-joshua-sanders-d': {
    	name: 'Легин',
      img:  'https://mirai.senkuro.net/cards/characters/254130708455507510/6df0d047b8afb17bff16a4905baa0b541decd8a6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tfvotda-asen-adel-b': {
    	name: 'Аквамарин Хосино',
      img:  'https://mirai.senkuro.net/cards/characters/55436692864537123/8c55ba7afa449a94c839a79976f41dc701dbb4a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'irywitlym-elisa-di-lapelsia-d': {
    	name: 'Алукард',
      img:  'https://mirai.senkuro.net/cards/characters/52660272984290039/b521a02451686e66906243b23d078e453793bfb4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmhjbg-chungwoo-ryu-d': {
    	name: 'Рокси Мигурдия',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542268963/5c78bfa94c4d49eff85c5db7483382bca56dbbdf.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
  });
})();

(() => {
/* ============================================================
 *  FRAMEWORK
 * ============================================================ */
const Fw = (() => {
  /* ── Защита от двойного запуска ─────────────────────────────
   * Если включены ДВЕ версии скрипта (старая + новая одновременно),
   * они воюют за один DOM: одна ставит маркеры/баннер, вторая их
   * сносит (el.remove(), безусловный unmarkProfile) — и оба
   * экземпляра кормят свои MutationObserver → applyCurrent
   * крутится 60 раз/сек и грузит процессор. DOM-маркер ставится
   * СИНХРОННО, поэтому второй экземпляр (даже в другом изолированном
   * мире юзерскриптов) видит его и не стартует.
   * В Tampermonkey должна быть включена только ОДНА версия. */
  if (document.getElementById('fw-instance-guard')) {
    console.warn('[fw] Уже работает другой экземпляр этого скрипта — этот запуск отключён. '
      + 'Оставь в Tampermonkey только одну версию (старые отключи/удали).');
    return { __duplicate: true };
  }
  try {
    const guard = document.createElement('div');
    guard.id = 'fw-instance-guard';
    guard.style.display = 'none';
    (document.head || document.documentElement).appendChild(guard);
  } catch (e) { /* documentElement существует всегда */ }

  /* Статичные правила, без которых механизм баннера ломается: Vue при
   * перерисовке может затереть наш inline display:none у спрятанного
   * баннера (сброс style-атрибута) — дублируем скрытие CSS-правилом
   * по data-атрибуту. */
  function ensureCoreStyles() {
    let el = document.getElementById('fw-core-styles');
    if (el) return;
    el = document.createElement('style');
    el.id = 'fw-core-styles';
    el.textContent = '[data-fw-banner-hidden] { display: none !important; }';
    /* Если скрипт стартует раньше, чем появился <html> (например
     * @run-at document-start), documentElement ещё null — и appendChild
     * падал, обрывая весь фреймворк. В этом случае ждём DOMContentLoaded. */
    const host = document.head || document.documentElement;
    if (!host) {
      document.addEventListener('DOMContentLoaded', ensureCoreStyles, { once: true });
      return;
    }
    host.appendChild(el);
  }
  ensureCoreStyles();

  const PARTS = ['avatar', 'avatarFrame', 'banner', 'wallpaper'];
  const PRESETS = {
    all:      PARTS.slice(),
    profile:  PARTS.slice(),
    cosmetic: ['avatar', 'avatarFrame'],
    none:     [],
  };

  /* Селекторы внутри <a>, по которым сажаем аватар/фрейм — покрывают и профиль, и списки */
  const AVATAR_SELECTORS = ['.avatar-pic img', '.avatar-wrapper__img img'];
  const FRAME_SELECTORS  = ['.avatar-frame img'];

  const state = {
    selfHandle: null,
    themes:     {},
    rules:      new Map(),                       // handle -> { theme, parts, extraHrefs?, alt? }
    cardReplaces: new Map(),                     // slug   -> { name?, img? }
    pageBackgrounds: new Map(),        // key = selector, value = { repurl, url }
    autoThemes: new Map(),                       // selector -> { integrate, nointegrate, parts }  (setuserstheme)
    globalParts: PARTS.slice(),                  // что применять на не-профильных
    debug: false,                                // подробный лог: Fw.debug(true)
    selectors: {
      profileAvatarLink: '.client-panel__avatar',   // <a> с аватаром в шапке профиля
      banner: '.banner-wrapper .client-bg__cover, .client-top .client-bg__cover, img[alt$="\'s banner"]',
      wallpaper:         'video.wallpaper-wrapper-media',
    },
  };

  /* ---------- утилиты ---------- */
  const isVideo = (u) => /\.(webm|mp4|mov|m4v|ogv)(\?.*)?$/i.test(u);
  const isImage = (u) => {
    if (!u || isVideo(u)) return false;
    return /\.(jpe?g|png|webp|gif|avif|bmp|svg)(\?.*)?$/i.test(u)
        || !/\.\w{2,5}(\?.*)?$/i.test(u);
  };
    /* ---------- сопоставление URL с текущим путём ----------
   *  repurl: '*'  | '/path' | 'https://site/path' | [ ... ]
   *  '*'                     → всегда true
   *  '/users/@192...'        → совпадает с pathname (и его подстраницами)
   *  'https://site/users/…'  → берём только pathname, сравниваем так же
   */
  function urlMatches(repurl, pathname) {
    if (!repurl || repurl === '*') return true;
    const urls = Array.isArray(repurl) ? repurl : [repurl];
    const norm = (u) => {
      if (u === '*') return '*';
      let p = u;
      try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) p = new URL(u).pathname; } catch {}
      if (!p.startsWith('/')) p = '/' + p;
      return p.replace(/\/+$/, '') || '/';
    };
    const cur = pathname.replace(/\/+$/, '') || '/';
    for (const u of urls) {
      const p = norm(u);
      if (p === '*') return true;
      if (cur === p) return true;
      if (p !== '/' && cur.startsWith(p + '/')) return true;  // подстраницы
    }
    return false;
  }
  /* Диагностика (Fw.diag()): observed — сколько мутаций увидел наблюдатель,
   * applies — сколько прогонов прошло, lastApplyMs — длительность прогона.
   * Если applies растёт пропорционально observed без действий пользователя —
   * где-то самокормление наблюдателя, ищем незащищённую запись в DOM. */
  const stats = { applies: 0, observed: 0, lastApplyAt: 0, lastApplyMs: 0 };

  /* Кэш CSS-переменных: пишем в style ТОЛЬКО реальные изменения.
   * Безусловная запись на каждый прогон давала мутации →
   * observer → applyCurrent → мутации — вечный цикл 60 раз/сек. */
  const cssVars = new Map();
  const setVar = (n, u) => {
    if (cssVars.get(n) === u) return;
    cssVars.set(n, u);
    document.documentElement.style.setProperty(`--${n}`, `url("${u}")`);
  };
  const delVar = (n) => {
    if (!cssVars.has(n)) return;
    cssVars.delete(n);
    document.documentElement.style.removeProperty(`--${n}`);
  };

    /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ПРАВИЛ
   *  Для каждого .rule(handle, ...) генерируем CSS, который ловит
   *  этого пользователя в ЛЮБОМ месте документа — профиль, друзья,
   *  чаты, упоминания — и подставляет КОНКРЕТНЫЙ URL из темы.
   * ============================================================ */
  /* Стили правил: пересобираем ТОЛЬКО когда правила менялись.
   * textContent у <style> всегда даёт childList-мутации и сбрасывает
   * весь CSS документа — записывать его каждый прогон нельзя. */
  let ruleStylesDirty = true;
  const invalidateRuleStyles = () => { ruleStylesDirty = true; };
  function syncRuleStyles() {
    if (!ruleStylesDirty) return;
    ruleStylesDirty = false;

    let el = document.getElementById('fw-rule-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-rule-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    for (const [handle, rule] of state.rules) {
      if (handle === state.selfHandle) continue;              // себя не трогаем — у нас --avatar / --avatar-frame
      const theme = state.themes[rule.theme];
      if (!theme) continue;
      const parts = resolveParts(rule.parts, theme);

      // ── Якоря: как узнать пользователя в DOM ──
      //  - относительный href       (/users/late, /users/@late, /conversations/~...)
      //  - полный href              (https://senkuro.me/users/late)
      const hrefs = [
        `/users/${handle}`,
        `/users/@${handle}`,
        ...(rule.extraHrefs || []),
      ];
      const anchors = [];
      for (const h of hrefs) {
        anchors.push(`a[href="${h}"]`);       // точный относительный
        anchors.push(`a[href$="${h}"]`);      // полный URL, оканчивающийся на этот путь
      }

      // ── Аватар ──
      if (parts.includes('avatar') && theme.avatar) {
        const sels = [];
        for (const a of anchors) {
          for (const s of AVATAR_SELECTORS) sels.push(`${a} ${s}`);
        }
        // фолбэк для мест, где ссылка ведёт не на профиль (превью в друзьях на твоём профиле,
        // тултипы, hover-карточки) — ловим по alt == display name
        if (rule.alt) sels.push(`img[alt="${rule.alt}"]`);

        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatar}") !important;\n  object-fit: cover !important;\n}`);
      }

      // ── Рамка ──
      if (parts.includes('avatarFrame') && theme.avatarFrame) {
        const sels = [];
        for (const a of anchors) {
          for (const s of FRAME_SELECTORS) sels.push(`${a} ${s}`);
        }
        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatarFrame}") !important;\n  object-fit: contain !important;\n}`);
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

/*  pageBackground(selector, repurl, url)
 *    repurl: путь | '*' (как в urlMatches) плюс спец-скоуп '@pages' —
 *            ВСЕ не-профильные страницы (главная, каталог, гильдии...).
 *            Профили не затрагиваются — у каждого пользователя своя тема.
 *    url:    ссылка на картинку ИЛИ '@self' — обои своей темы; разрешаются
 *            на каждый прогон, так что смена темы меняет и фон.
 *    Видео в background не положить: '@self' с видео идёт через наш
 *    постоянный слой applyWallpaperVideo (data-fw-wp-active).
 *  Пока фон активен на текущем пути, на <html> стоит атрибут
 *  data-fw-page-bg-active — зацепка для CSS (спрятать видео-обои сайта). */
function applyPageBackgrounds() {
    const pathname = location.pathname;
    const isProfile = /^\/users\/@?[^/?#]+/.test(pathname);
    const isSelfProfile = getContext().kind === 'self';
    let bgVideoUrl = null;
    const selfRule  = state.rules.get(state.selfHandle);
    const selfWallpaper = (selfRule && state.themes[selfRule.theme]?.wallpaper) || null;

    let anyMatch = false;

    for (const [selector, rule] of state.pageBackgrounds) {
        const match = rule.repurl === '@pages' ? !isProfile
                    : urlMatches(rule.repurl, pathname);
        if (match) anyMatch = true;

        // '@self' → обои своей темы. Только на своём профиле:
        // обои не должны расползаться по главной и чатам.
        const url = (rule.url === '@self')
          ? (isSelfProfile ? selfWallpaper : null)
          : rule.url;

        const els = document.querySelectorAll(selector);
        els.forEach(el => {
            if (match && url && !isVideo(url)) {
                // пишем только если нашего фона нет (или SPA его затёр);
                // сравниваем с РАЗРЕШЁННЫМ url — '@self' сам по себе в style не попадает
                if (el.dataset.fwPageBg === '1' && el.style.cssText.includes(url)) return;
                el.style.setProperty(
                    'background',
                    `url("${url}") center / cover no-repeat`,
                    'important'
                );
                el.dataset.fwPageBg = '1';
            } else if (el.hasAttribute('data-fw-page-bg')) {
                el.style.removeProperty('background');
                el.removeAttribute('data-fw-page-bg');
            }
        });

        if (match && url && isVideo(url)) bgVideoUrl = url;
    }

    // зацепка для CSS: прятать родные видео-обои сайта, когда наш фон активен
    const html = document.documentElement;
    if (anyMatch) { if (!html.hasAttribute('data-fw-page-bg-active')) html.setAttribute('data-fw-page-bg-active', ''); }
    else html.removeAttribute('data-fw-page-bg-active');

    return bgVideoUrl;
  }

  /* ── Слой обоев: одно решение на прогон ────────────────────────────
   *  Раньше applyWallpaper() гасил слой, а applyPageBackgrounds() снова
   *  его зажигал — на КАЖДЫЙ applyCurrent. Итог: display:none/block
   *  (и перезагрузка видео) — мигание. Теперь решение принимается один
   *  раз и применяется один раз.                                      */
  function setWallpaperLayer(url) {
    const want = url || null;
    if (want === wpWanted) return;        // ничего не изменилось — не трогаем DOM
    wpWanted = want;
    if (want) applyWallpaperVideo(want);
    else clearWallpaperVideo();
  }

  function clearRuleStyles() {
    const el = document.getElementById('fw-rule-styles');
    if (el) el.textContent = '';
  }
  
      /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ДЛЯ КАРТОЧЕК (replacecards)
   *  repurl задаёт, где применять замену:
   *    '*'                     — везде
   *    '/users/@192...'        — только на этой странице (и её подстраницах)
   *    'https://site/…'        — то же, берётся только pathname
   *    [ '/users/@…', '/cards/…' ] — несколько путей
   *  Если repurl не задан — считается '*' (обратная совместимость).
   * ============================================================ */
  /* Стили карточек: пересборка только при изменении правил
   * или смене пути (repurl скоупит по pathname). */
  let cardStylesDirty = true;
  let cardStylesPath = null;
  function syncCardStyles() {
    const path = location.pathname;
    if (!cardStylesDirty && cardStylesPath === path) return;
    cardStylesDirty = false;
    cardStylesPath = path;

    let el = document.getElementById('fw-card-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-card-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    const pathname = location.pathname;

    for (const [slug, data] of state.cardReplaces) {
      if (!slug) continue;
      if (!urlMatches(data.repurl, pathname)) continue;     // ← скоуп по repurl

      const href    = `/cards/${slug}`;
      const anchors = [`a[href="${href}"]`, `a[href$="${href}"]`];

      // ── Картинка ──
      if (data.img) {
        const sels = anchors.map(a => `${a} img`);
        out.push(`${sels.join(',\n')} {\n  content: url("${data.img}") !important;\n}`);
      }

      // ── Название (только в модалке превью коллекции) ──
      if (data.name) {
        const safeName = String(data.name)
          .replace(/\\/g, '\\\\')
          .replace(/'/g, "\\'");

        const spanSels  = anchors.map(a => `.modal-coll-card__inner ${a} .card-name > span:first-child`);
        const afterSels = spanSels.map(s => `${s}::after`);

        out.push(`${spanSels.join(',\n')} {\n  font-size: 0 !important;\n}`);
        out.push(
          `${afterSels.join(',\n')} {\n` +
          `  font-size: 1.4rem !important;\n` +
          `  content: '${safeName}' !important;\n` +
          `}`
        );
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

  function clearCardStyles() {
    const el = document.getElementById('fw-card-styles');
    if (el) el.textContent = '';
  }

  /* ============================================================
   *  БАННЕР — работаем с ЖИВЫМ элементом сайта, узлы не подменяем
   *
   *  Почему нельзя заменять элемент через replaceWith и
   *  восстанавливать его из outerHTML-снапшота (старый вариант):
   *  SPA держит ссылку на свой узел. После replaceWith он
   *  продолжал обновлять уже удалённый <img>, поэтому его
   *  собственный баннер больше не подставлялся, а снапшот,
   *  снятый на ПРЕДЫДУЩЕЙ странице (твоём профиле), навсегда
   *  оставался в DOM — отсюда «мой баннер и мой alt» на чужих
   *  профилях.
   *
   *  - тема-картинка → меняем только src у живого <img>: при
   *    навигации SPA сам выставит правильные src/alt баннера
   *    нового владельца профиля.
   *  - тема-видео    → живой <img> прячем (display:none), рядом
   *    вставляем свой <video>; узел сайта остаётся в DOM и
   *    продолжает обновляться SPA.
   *  - clearBanner   → убирает только СВОИ элементы, снимает
   *    прячет-маркеры. НИКАКИХ восстановлений из снапшотов.
   * ============================================================ */
  function unhideBannerBase(base) {
    if (!base || !base.dataset.fwBannerHidden) return;
    base.style.display = base.dataset.fwBannerPrevDisplay || '';
    delete base.dataset.fwBannerHidden;
    delete base.dataset.fwBannerPrevDisplay;
  }

  function hideBannerBase(base) {
    if (!base || base.dataset.fwBannerHidden) return;
    base.dataset.fwBannerPrevDisplay = base.style.display || '';
    base.style.display = 'none';
    base.dataset.fwBannerHidden = '1';
    delete base.dataset.fwBannerApplied;
  }

  function clearBanner() {
    delVar('banner');

    // убираем только СВОИ вставленные элементы
    document.querySelectorAll('[data-fw-banner-applied]').forEach(el => {
      if (el.tagName === 'VIDEO' || el.dataset.fwBannerForeign === '1') el.remove();
      else delete el.dataset.fwBannerApplied;    // живой img сайта — только снимаем маркер
    });

    // возвращаем спрятанные нами элементы сайта (src НЕ трогаем —
    // при навигации SPA сам поставит баннер текущей страницы)
    document.querySelectorAll('[data-fw-banner-hidden]').forEach(unhideBannerBase);
  }

  function applyBanner(url) {
    if (!url) return clearBanner();

    const wantVid = isVideo(url);

    // наш след от прошлого применения (может висеть и на живом img сайта)
    let ours = document.querySelector('[data-fw-banner-applied]');
    if (ours && !ours.isConnected) { ours.remove(); ours = null; }

    // Vue мог пересоздать родной баннер (поллинг, перерисовка): новый <img>
    // появляется ВИДИМЫМ, а быстрые пути ниже его не прячут — до медленного
    // прогона (для видео-темы — навсегда) рядом с нашим баннером торчит
    // родной. Прячем «беглецов» сразу; записи идемпотентны и observer
    // (childList) не кормят.
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el === ours || el.dataset.fwBannerHidden) continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      hideBannerBase(el);
    }

    // ── 1. Быстрые пути: тип баннера совпадает с уже установленным ──
    if (ours && wantVid && ours.tagName === 'VIDEO') {
      if (ours.dataset.fwBannerApplied !== url) {
        ours.dataset.fwBannerApplied = url;
        ours.src = url;
        ours.load();
        playWhenReady(ours);
      }
      delVar('banner');
      return;
    }
    if (ours && !wantVid && ours.tagName === 'IMG') {
      // правим ТОЛЬКО src — узел остаётся родным для SPA
      if (ours.getAttribute('src') !== url) ours.setAttribute('src', url);
      if (ours.dataset.fwBannerApplied !== url) ours.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // ── 2. Смена типа / первый запуск ──
    if (ours && (ours.tagName === 'VIDEO' || ours.dataset.fwBannerForeign === '1')) {
      ours.remove();                            // наш старый вставленный элемент
      ours = null;
    }

    // база: спрятанный нами элемент сайта или живой баннер по селектору.
    // СВОИ вставки (integrated-баннер) базой быть не могут: они стоят первыми
    // в .client-top, querySelector находил их раньше живого баннера сайта,
    // видеобаннер вставлялся ВНУТРЬ integrated-блока и удалялся вместе с ним
    // в applyIntegratedBanner — у пользователей со своим фото-баннером
    // видеобаннер так и не появлялся.
    let base = null;
    for (const el of document.querySelectorAll('[data-fw-banner-hidden]')) {
      if (el.isConnected && !el.closest('[data-fw-integrated-banner]')) { base = el; break; }
    }
    if (!base) {
      for (const el of document.querySelectorAll(state.selectors.banner)) {
        if (el.dataset.fwBannerHidden) continue;
        if (el.closest('[data-fw-integrated-banner]')) continue;
        if (el.tagName === 'IMG' || el.tagName === 'VIDEO') { base = el; break; }
      }
    }
    if (!base) return;                          // баннера в DOM нет — нечего менять

    if (wantVid) {
      const v = document.createElement('video');
      if (base.className) v.className = base.className;
      if (base.getAttribute('style')) v.setAttribute('style', base.getAttribute('style'));
      Object.assign(v, { autoplay: true, loop: true, muted: true, playsInline: true, preload: 'auto' });
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.src = url;
      v.dataset.fwBannerApplied = url;
      base.parentNode.insertBefore(v, base.nextSibling);
      v.load();
      playWhenReady(v);
      hideBannerBase(base);                     // прячем, но НЕ удаляем
      delVar('banner');
      return;
    }

    // тема-картинка
    if (base.tagName === 'IMG') {
      unhideBannerBase(base);
      if (base.getAttribute('src') !== url) base.setAttribute('src', url);
      if (base.dataset.fwBannerApplied !== url) base.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // база — видео сайта: прячем его, рядом вставляем свой img
    const im = document.createElement('img');
    if (base.className) im.className = base.className;
    if (base.getAttribute('style')) im.setAttribute('style', base.getAttribute('style'));
    im.src = url;
    im.dataset.fwBannerApplied = url;
    im.dataset.fwBannerForeign = '1';
    base.parentNode.insertBefore(im, base.nextSibling);
    hideBannerBase(base);
    setVar('banner', url);
  }

  /* ============================================================
   *  ОБОИ — image через background: var(--wallpaper);
   *  video — СОБСТВЕННЫЙ постоянный <video>-слой.
   *
   *  Почему не свапать источник у родного
   *  video.wallpaper-wrapper-media (предыдущие варианты):
   *  Vue при каждой навигации пересоздаёт/перепатчит элемент —
   *  наш src сбрасывался, webm грузился заново, и на время
   *  загрузки оставался виден кадр родных обоев → «мигание» при
   *  кликах по nav bar.
   *
   *  Схема теперь: свой <video id="fw-wallpaper-video"> живёт
   *  ПОСТОЯННО (вне Vue) и переживает любые навигации. Показываем
   *  его (атрибут data-fw-wp-active на <html>) только когда кадр
   *  реально готов (loadeddata) — до этого видны родные обои,
   *  «пустого» кадра нет. Родной элемент сайта не трогаем вовсе —
   *  CSS прячет его, пока активен наш слой.
   * ============================================================ */
  function playWhenReady(v) {
    const go = () => { const p = v.play(); if (p && p.catch) p.catch(() => {}); };
    v.addEventListener('loadeddata', go, { once: true });
    setTimeout(go, 2000);                       // если событие уже проскочило
    go();
  }

  const wpLayer = { url: null };
  // ЖЕЛАЕМЫЙ слой обоев на текущий прогон. Меняется только когда меняется
  // решение (тема/фон), а не на каждом applyCurrent.
  let wpWanted = null;

  function ensureFwWpVideo() {
    let v = document.getElementById('fw-wallpaper-video');
    if (v && v.isConnected) return v;
    v = document.createElement('video');
    v.id = 'fw-wallpaper-video';
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('preload', 'auto');
    // ВАЖНО: живёт в <body> ВНЕ Vue-поддерева. Прежняя вставка «рядом с
    // .wallpaper-wrapper» ломала мобильную версию: Vue при перерисовке сносил
    // слой вместе с поддеревом, а applyWallpaperVideo по короткому пути
    // (wpLayer.url совпал) «оживлял» ПУСТОЙ элемент — на <html> висел
    // data-fw-wp-active при отсутствии src у видео (см. LATE_mobile.html).
    (document.body || document.documentElement).appendChild(v);
    return v;
  }

  function showFwWpVideo(v) {
    const html = document.documentElement;
    // setAttribute с тем же значением всё равно даёт мутацию — только переход
    if (!html.hasAttribute('data-fw-wp-active')) html.setAttribute('data-fw-wp-active', '');
    if (v.paused) playWhenReady(v);
  }

  function hideFwWpVideo(v) {
    // removeAttribute отсутствующего атрибута — no-op без мутации
    document.documentElement.removeAttribute('data-fw-wp-active');
    if (v && !v.paused) v.pause();
  }

  function applyWallpaperVideo(url) {
    const v = ensureFwWpVideo();

    // Показываем слой только когда файл реально загружен (loadeddata):
    // до этого видны родные обои сайта, "пустого" кадра нет.
    const show = () => {
      if (wpLayer.url !== url) return;          // пока грузили, тема сменилась
      showFwWpVideo(v);
    };

    // Тот же файл, что уже играет — НЕ перезагружаем: именно это убирает
    // мигание при навигации. Проверяем ИМЕННО src элемента, а не
    // wpLayer.url: wpLayer.url обнуляется в clearWallpaperVideo(), и
    // старая проверка приводила к перезагрузке видео (v.src=...; v.load())
    // на КАЖДЫЙ прогон — чёрный кадр = мигание.
    if (v.getAttribute('src') === url) {
      wpLayer.url = url;
      if (v.readyState >= 2) show();
      else v.addEventListener('loadeddata', show, { once: true });
      return;
    }

    wpLayer.url = url;
    v.addEventListener('loadeddata', show, { once: true });
    v.addEventListener('error', () => {
      if (wpLayer.url === url) console.warn('[fw] wallpaper: не загрузилось', url);
    }, { once: true });
    v.src = url;
    v.load();
  }

  function clearWallpaperVideo() {
    wpLayer.url = null;
    const v = document.getElementById('fw-wallpaper-video');
    if (v) hideFwWpVideo(v);
    // родные обои сайта не трогаем — Vue сам показывает актуальные
  }

  function applyWallpaper(url) {
    // НЕ трогаем видео-слой здесь: его включает/выключает setWallpaperLayer
    // в конце applyCurrent — один раз за прогон, по общему решению.
    if (!url) {
      delVar('wallpaper');
      document.documentElement.removeAttribute('data-wallpaper-kind');
      return;
    }
    if (isImage(url)) {
      if (document.documentElement.dataset.wallpaperKind !== 'image') {
        document.documentElement.dataset.wallpaperKind = 'image';
      }
      setVar('wallpaper', url);
    } else if (isVideo(url)) {
      document.documentElement.removeAttribute('data-wallpaper-kind');
      delVar('wallpaper');
    }
  }

  function clearWallpaper() {
    delVar('wallpaper');
    document.documentElement.removeAttribute('data-wallpaper-kind');
    clearWallpaperVideo();
  }
  
      /* ============================================================
   *  ИНТЕГРИРОВАННЫЙ БАННЕР (theme.integrateBanner === true)
   *  Только для чужих профилей (ctx.kind === 'user').
   *  По контракту: при integrateBanner === true родного баннера
   *  в DOM НЕТ — прятать нечего, ничего не скрываем.
   *
   *  Вставляет в .client-top ПЕРВЫМ элементом:
   *    <div class="banner-wrapper client-bg" data-fw-integrated-banner>
   *      <img src="..." alt="$username's banner" class="client-bg__cover" data-fw-banner>
   *    </div>
   *
   *  Пока активен — на <html> вешается data-fw-integrated-banner-active,
   *  чтобы CSS поправил margin-top у .container--wallpaper.
   * ============================================================ */
  function applyIntegratedBanner(theme, ctx) {
    const top  = document.querySelector('.client-top');
    const html = document.documentElement;

    if (!top) {
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    let el = top.querySelector('[data-fw-integrated-banner]');

    const eligible = ctx && ctx.kind === 'user'
      && theme
      && theme.integrateBanner === true
      && theme.banner
      && isImage(theme.banner);

    if (!eligible) {
      if (el) el.remove();
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    const rule    = state.rules.get(ctx.handle);
    const altText = (rule?.alt || ctx.handle) + "'s banner";

    if (!el) {
      el = document.createElement('div');
      el.className = 'banner-wrapper client-bg';
      el.setAttribute('data-fw-integrated-banner', '');
      el.innerHTML = '<img class="client-bg__cover" data-fw-banner="">';
      top.insertBefore(el, top.firstChild);      // именно первым элементом
    }

    const img = el.querySelector('img');
    if (img) {
      if (img.getAttribute('src') !== theme.banner) img.src = theme.banner;
      if (img.getAttribute('alt') !== altText)     img.alt = altText;
    }

    if (!html.hasAttribute('data-fw-integrated-banner-active')) {
      html.setAttribute('data-fw-integrated-banner-active', '');
    }
  }
  
    /* ============================================================
   *  ЭМОДЗИ-СТАТУС рядом с именем (только на своём профиле)
   *  Вставляет в .client-header > header ВТОРЫМ элементом:
   *    <span class="emoji-status"><img src="..." alt=""></span>
   *  Источник — theme.emoji. Если не задан — не вставляем.
   * ============================================================ */
  function applyEmojiStatus(theme, ctx) {
    const header = document.querySelector('.client-header > header');
    const existing = document.querySelector('[data-fw-emoji]');

    const eligible = ctx && ctx.kind === 'self'
      && theme
      && theme.emoji
      && isImage(theme.emoji);

    if (!eligible) {
      if (existing) existing.remove();
      return;
    }

    if (!header) return;

    let el = existing && existing.closest('.client-header > header') ? existing : null;
    if (!el) {
      el = document.createElement('span');
      el.className = 'emoji-status';
      el.setAttribute('data-fw-emoji', '');
      el.innerHTML = '<img alt="">';

      // вставить вторым элементом: сразу после <h1>, если он есть
      const h1 = header.querySelector('h1');
      if (h1 && h1.nextSibling) header.insertBefore(el, h1.nextSibling);
      else if (h1)               header.appendChild(el);
      else                       header.insertBefore(el, header.firstChild);
    }

    const img = el.querySelector('img');
    if (img && img.getAttribute('src') !== theme.emoji) img.src = theme.emoji;
  }

  /* ============================================================
   *  ПРОФИЛЬ — ищем .client-panel__avatar и его содержимое
   * ============================================================ */
  function findProfileAvatar() {
    const link = document.querySelector(state.selectors.profileAvatarLink);
    if (!link) return null;
    // селектор [alt=] — синтаксическая ошибка (бросает исключение и
    // ломает весь applyCurrent, если .avatar не найден)
    const avatar = link.querySelector('.avatar') || link.querySelector('.avatar-wrapper');
    if (!avatar) return null;
    return {
      link,
      avatar,
      frame:     avatar.querySelector('.avatar-frame img[alt="avatar frame"]'),
      imgAvatar: avatar.querySelector('.avatar-pic img:not([alt="avatar frame"])'),
      wrapper:   avatar.querySelector('.avatar-wrapper'),
    };
  }

  /* Маркер: атрибут стоит РОВНО на owner (или снят со всех при
   * owner = null). removeAttribute отсутствующего — no-op без
   * мутации, setAttribute — только если маркера ещё нет. Так
   * повторный прогон ничего не пишет и не кормит observer. */
  function setMarker(attr, owner) {
    document.querySelectorAll(`[${attr}]`).forEach(el => {
      if (el !== owner) el.removeAttribute(attr);
    });
    if (owner && !owner.hasAttribute(attr)) owner.setAttribute(attr, '');
  }

  function unmarkProfile() {
    setMarker('data-fw-profile', null);
    setMarker('data-fw-avatar', null);
    setMarker('data-fw-avatar-bg', null);
    setMarker('data-fw-frame', null);
    delVar('user-avatar');
    delVar('user-frame');
  }

  function markProfile(theme, parts) {
    const ctx = getContext();
    const active = theme && (ctx.kind === 'user' || ctx.kind === 'self')
      ? findProfileAvatar() : null;
    if (!active) return unmarkProfile();

    const { link, frame, imgAvatar, wrapper } = active;

    setMarker('data-fw-profile', link);

    // аватар: маркер на img, либо (если картинки нет) на wrapper-фолбэк
    if (parts.includes('avatar') && theme.avatar) {
      setVar('user-avatar', theme.avatar);
      setMarker('data-fw-avatar', imgAvatar);
      setMarker('data-fw-avatar-bg', imgAvatar ? null : wrapper);
    } else {
      delVar('user-avatar');
      setMarker('data-fw-avatar', null);
      setMarker('data-fw-avatar-bg', null);
    }

    // рамка
    if (parts.includes('avatarFrame') && theme.avatarFrame) {
      setVar('user-frame', theme.avatarFrame);
      setMarker('data-fw-frame', frame);
    } else {
      delVar('user-frame');
      setMarker('data-fw-frame', null);
    }
  }

  /* ============================================================
   *  КОНТЕКСТ И ПРАВИЛА
   * ============================================================ */
  /* Разделы сайта, у которых СВОЯ обложка в шапке: туда СВОЙ баннер
   * пользователя не ставим — гильдии всегда несут свой баннер/логотип.
   * На этих страницах тема работает только для обоев и аватарки.
   * Появятся другие такие разделы (ивенты, кланы...) — добавить regex в список. */
  const BANNER_OWNER_PATHS = [
    /^\/guilds(\/|$)/,
  ];

  function getContext() {
    const path = location.pathname;
    const m = path.match(/^\/users\/@?([^/?#]+)/);
    if (m) {
      const handle = decodeURIComponent(m[1]);
      if (state.selfHandle && handle === state.selfHandle) return { kind: 'self', handle };
      return { kind: 'user', handle };
    }
    if (BANNER_OWNER_PATHS.some(re => re.test(path))) return { kind: 'page', ownsBanner: true };
    return { kind: 'page' };
  }

  function resolveParts(spec, theme) {
    if (!theme) return [];
    if (spec == null) spec = 'all';
    const list = typeof spec === 'string'
      ? (PRESETS[spec] ?? [spec])
      : Array.isArray(spec) ? spec : [];
    return list.filter(p => theme[p]);
  }

  /* ============================================================
   *  АВТОТЕМА ПО СОДЕРЖИМОМУ ПРОФИЛЯ (setuserstheme)
   *  Если на странице профиля найден selector:
   *    - у владельца НЕТ своего баннера → тема cfg.integrate
   *      (наш баннер интегрируется в страницу);
   *    - свой баннер ЕСТЬ → тема cfg.nointegrate (не интегрируется).
   *  Работает только на чужих профилях БЕЗ правила .rule/.ruleset
   *  (явные правила всегда имеют приоритет).
   * ============================================================ */
  function profileHasOwnBanner() {
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;   // наша вставка — не «свой»
      return true;    // любой родной баннер сайта, даже спрятанный нами ранее
    }
    return false;
  }

  function resolveAutoTheme() {
    if (!state.autoThemes.size) return null;
    for (const [selector, cfg] of state.autoThemes) {
      if (!document.querySelector(selector)) continue;         // маркера нет — мимо
      const name  = profileHasOwnBanner() ? cfg.nointegrate : cfg.integrate;
      const theme = name ? state.themes[name] : null;
      return theme ? { theme, parts: cfg.parts } : null;
    }
    return null;
  }

    function applyCurrent() {
    const t0 = performance.now();
    stats.applies++;
    stats.lastApplyAt = Date.now();

    // 0) Пересобрать CSS правил — тогда «чужие» темы работают везде
    syncRuleStyles();
    syncCardStyles();

    const ctx = getContext();
    const selfRule  = state.rules.get(state.selfHandle);
    const selfTheme = selfRule && state.themes[selfRule.theme];

    // 1) Своя мини-аватарка в навбаре — везде
    if (selfTheme) {
      if (selfTheme.avatar)      setVar('avatar', selfTheme.avatar);
      if (selfTheme.avatarFrame) setVar('avatar-frame', selfTheme.avatarFrame);
    }

    // 2) Тема для текущей страницы
    let pageTheme = null;
    let pageParts = [];

    if (ctx.kind === 'page') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? state.globalParts.filter(p => selfTheme[p]) : [];
      // ОБОИ — только в своём профиле. Иначе слой #fw-wallpaper-video
      // (fixed, inset:0) перекрывал обои на главной, в чатах и везде.
      pageParts = pageParts.filter(p => p !== 'wallpaper');
      // Гильдии и другие разделы со своей обложкой: часть 'banner' выпадает,
      // чтобы наш баннер не подменял их собственный. applyBanner(null) при
      // этом заодно чистит маркеры старой версии, если она успела
      // подменить баннер гильдии до обновления.
      if (ctx.ownsBanner) pageParts = pageParts.filter(p => p !== 'banner');
    } else if (ctx.kind === 'self') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? resolveParts(selfRule.parts, selfTheme) : [];
    } else {
      const rule = state.rules.get(ctx.handle);
      pageTheme = rule && state.themes[rule.theme];
      if (pageTheme) {
        pageParts = resolveParts(rule.parts, pageTheme);
        // чужие профили: обои темы НЕ применяем (только аватар/рамка/баннер)
        pageParts = pageParts.filter(p => p !== 'wallpaper');
      } else {
        // setuserstheme: автотема по содержимому профиля (нижний приоритет)
        const auto = resolveAutoTheme();
        if (auto) {
          pageTheme = auto.theme;
          pageParts = resolveParts(auto.parts, pageTheme).filter(p => p !== 'wallpaper');
        }
      }
    }

    // 3) Решаем, идём ли через «интегрированный баннер» (только для чужих профилей)
    const useIntegrated = ctx.kind === 'user'
      && pageTheme?.integrateBanner === true
      && pageTheme.banner
      && isImage(pageTheme.banner);

    // 4) Интегрированный баннер — СНАЧАЛА вставка/удаление. Если убрать его
    //    после applyBanner, его <img> успевает перехватить выбор базы и
    //    видеобаннер вставляется внутрь integrated-блока, а затем удаляется
    //    вместе с ним (см. applyBanner).
    applyIntegratedBanner(useIntegrated ? pageTheme : null, ctx);

    // 5) Баннер и обои
    //    Если интегрированный — обычный механизм (--banner / видео-свап) не трогаем
    applyBanner(useIntegrated
      ? null
      : (pageParts.includes('banner') && pageTheme?.banner ? pageTheme.banner : null));

    // ОБОИ темы: только в своём профиле (см. фильтр pageParts выше)
    const themeWallpaper = (pageParts.includes('wallpaper') && pageTheme?.wallpaper)
      ? pageTheme.wallpaper : null;
    applyWallpaper(themeWallpaper);

    // 6) Маркеры профиля
    if (ctx.kind === 'self' || ctx.kind === 'user') {
      markProfile(pageTheme, pageParts);
    } else {
      unmarkProfile();
    }
    // 7) Эмодзи-статус рядом с именем (только self)
    applyEmojiStatus(ctx.kind === 'self' ? selfTheme : null, ctx);

    // 8) Фоны страниц (pageBackground) — строго ПОСЛЕ applyWallpaper: иначе
    //    на не-профильных страницах clearWallpaper() от applyWallpaper(null)
    //    гасил '@self'-видео-слой, только что включённый фоном страницы.
    const bgVideo = applyPageBackgrounds();

    // Слой обоев: фон страницы важнее темы, но решение — одно на прогон
    setWallpaperLayer(bgVideo || (isVideo(themeWallpaper) ? themeWallpaper : null));

    stats.lastApplyMs = Math.round(performance.now() - t0);
    if (state.debug) {
      console.log('[fw] apply', ctx.kind + (ctx.handle ? ':' + ctx.handle : ''),
        '| banner:', (ctx.kind === 'page' && ctx.ownsBanner) ? 'guild — свой'
                  : (pageParts.includes('banner') && pageTheme?.banner ? 'тема' : '—'),
        '| wallpaper:', pageParts.includes('wallpaper') && pageTheme?.wallpaper ? 'тема' : '—',
        '| pageBg:', state.pageBackgrounds.size ? 'on' : 'off',
        '| ' + stats.lastApplyMs + 'ms');
    }
  }

  /* ============================================================
   *  РЕАКТИВНОСТЬ
   * ============================================================ */
  let lastUrl = location.href;
  let rafId = 0;

  function scheduleApply() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; applyCurrent(); });
  }

  function onMaybeNavigate() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      scheduleApply();
    }
  }

  // Navigation API — pushState / back / forward в современных SPA
  if (globalThis.navigation?.addEventListener) {
    navigation.addEventListener('navigatesuccess', () => {
      lastUrl = location.href;
      scheduleApply();
    });
  }
  window.addEventListener('popstate', onMaybeNavigate);

  // DOM-мутации — перерисовки SPA + смена URL вместе с ними
  const obs = new MutationObserver(() => {
    stats.observed++;
    onMaybeNavigate();
    scheduleApply();
  });
  const startObs = () => obs.observe(document.body, { childList: true, subtree: true });
  if (document.body) startObs();
  else document.addEventListener('DOMContentLoaded', startObs, { once: true });

  // Страховка: раз в секунду проверяем URL (для навигаций без DOM-мутаций)
  setInterval(onMaybeNavigate, 1000);

  scheduleApply();

  /* ============================================================
   *  ПУБЛИЧНОЕ API
   * ============================================================ */
  return {
    /* темы */
    addTheme(name, data) { state.themes[name] = data; invalidateRuleStyles(); scheduleApply(); return this; },
    registerThemes(map)  {
			Object.assign(state.themes, map);
			invalidateRuleStyles();
			scheduleApply();
			return this;
		},
    removeTheme(name)    { delete state.themes[name]; invalidateRuleStyles(); scheduleApply(); return this; },

    /* кто я */
    setSelf(handle) { state.selfHandle = handle; invalidateRuleStyles(); scheduleApply(); return this; },

    /* своя тема */
    selfTheme(name, parts = 'all') {
      if (!state.selfHandle) { console.warn('[fw] setSelf first'); return this; }
      state.rules.set(state.selfHandle, { theme: name, parts });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* правила для других
     * rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null)
     *  extraHrefs — дополнительные href (напр. /conversations/~ID), где узнавать пользователя
     *  alt        — display name для мест, где ссылка ведёт не на профиль (превью в друзьях)
     */
    rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null) {
      if (themeName == null) state.rules.delete(handle);
      else state.rules.set(handle, { theme: themeName, parts, extraHrefs, alt });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },
    removeRule(handle) { state.rules.delete(handle); invalidateRuleStyles(); scheduleApply(); return this; },

    /* ── ПАКЕТ ПРАВИЛ: одна тема на несколько пользователей ──
     * Было:  .rule('shiruho','adept','all',[],'Zarnoe')
     *        .rule('negezor','adept','all',[],'Negezor') …
     * Стало: .ruleset('adept','all',{ shiruho:'Zarnoe', negezor:'Negezor', … })
     *   map: handle → alt (display name для img[alt="…"]) | null |
     *        { alt, extraHrefs }
     *   .ruleset(null, parts, {…}) — удалить правила перечисленных handle
     */
    ruleset(themeName, parts = 'all', map = {}) {
      for (const [handle, v] of Object.entries(map || {})) {
        if (themeName == null) { state.rules.delete(handle); continue; }
        const alt   = (v && typeof v === 'object') ? (v.alt ?? null) : (v ?? null);
        const extra = (v && typeof v === 'object') ? (v.extraHrefs ?? []) : [];
        state.rules.set(handle, { theme: themeName, parts, extraHrefs: extra, alt });
      }
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* ── АВТОТЕМА ПО ПРОФИЛЮ ──
     * setuserstheme({ integrate: 'podsos', noinegrate: 'podsos_no_banner' },
     *               'all', '.client-header__ver')
     * На чужом профиле, у которого НЕТ темы через .rule/.ruleset:
     *   - селектор найден и своего баннера нет → тема integrate
     *     (наш баннер интегрируется в страницу);
     *   - селектор найден и свой баннер есть → тема noinegrate
     *     (не интегрируется, баннер подменяется обычным механизмом).
     * Ключи: integrate — обязателен, noinegrate (или nointegrate) — нет.
     * Сброс: .setuserstheme(null, null, '.client-header__ver')
     */
    setuserstheme(themes, parts = 'all', selector = null) {
      if (!selector) { console.warn('[fw] setuserstheme: нужен selector'); return this; }
      if (!themes) { state.autoThemes.delete(selector); scheduleApply(); return this; }
      state.autoThemes.set(selector, {
        integrate:   themes.integrate   ?? null,
        nointegrate: themes.noinegrate ?? themes.nointegrate ?? null,
        parts,
      });
      scheduleApply();
      return this;
    },
    
    /* ── фоны отдельных страниц ──
		 * pageBackground(selector, repurl, url)
		 *  selector — CSS-селектор элемента (например '.wrapper')
		 *  repurl   — где применять: '*' | '@pages' | '/conversations' | [ '/a', '/b' ]
		 *  url      — ссылка на картинку, либо '@self' — обои своей темы
		 *  Чтобы убрать: pageBackground('.wrapper')  без url
		 */
		pageBackground(selector, repurl, url) {
		    if (!url) state.pageBackgrounds.delete(selector);
		    else state.pageBackgrounds.set(selector, { repurl, url });
		    applyPageBackgrounds();
		    return this;
		},
    
    /* ── подмена карточек ──
     * replacecards({ 'slug': { name?, img? }, ... })
     *  - мерж: добавляет/обновляет указанные slug'и, остальные не трогает
     *  - если передать null — очистить всё
     *  - у slug можно сбросить одной карточки через replacecards({ 'slug': null })
     */
    replacecards(map) {
      if (!map || typeof map !== 'object') {
        state.cardReplaces.clear();
      } else {
        for (const [slug, data] of Object.entries(map)) {
          if (data == null) state.cardReplaces.delete(slug);
          else state.cardReplaces.set(slug, { ...data });
        }
      }
      cardStylesDirty = true;
      syncCardStyles();
      return this;
    },
    removeCard(slug) { state.cardReplaces.delete(slug); cardStylesDirty = true; syncCardStyles(); return this; },
    clearCards()     { state.cardReplaces.clear(); cardStylesDirty = true; syncCardStyles(); return this; },

    /* что применять на не-профильных страницах */
    globalParts(parts) { state.globalParts = parts; scheduleApply(); return this; },

    /* селекторы */
    selectors(sel) { Object.assign(state.selectors, sel); scheduleApply(); return this; },

    /* диагностика мерцания/циклов: смотри applies vs observed и lastApplyMs */
    diag() {
      return {
        ...stats,
        url: location.href,
        rules: state.rules.size,
        themes: Object.keys(state.themes).length,
        pageBackgrounds: [...state.pageBackgrounds.entries()],
        cssVars: [...cssVars.keys()],
        wpLayerUrl: wpLayer.url,
      };
    },
    /* подробный лог каждого прогона в консоль */
    debug(on = true) { state.debug = !!on; scheduleApply(); return this; },

    /* ручное применение */
    apply: applyCurrent,

    /* полный сброс всего, что мы навесили */
    reset() {
      delVar('avatar'); delVar('avatar-frame');
      clearBanner(); clearWallpaper(); unmarkProfile();
      state.pageBackgrounds.clear();

      document.querySelectorAll('[data-fw-integrated-banner]').forEach(el => el.remove());
      document.documentElement.removeAttribute('data-fw-integrated-banner-active');

      document.querySelectorAll('[data-fw-emoji]').forEach(el => el.remove());   // ← новая

      state.rules.clear();          clearRuleStyles();
      state.autoThemes.clear();
      state.cardReplaces.clear();   clearCardStyles();
    },

    /* диагностика */
    getContext,
    inspect: () => ({
      selfHandle: state.selfHandle,
      themeNames: Object.keys(state.themes),
      rules: [...state.rules.entries()].map(([h, r]) => ({ handle: h, ...r })),
      globalParts: state.globalParts,
      autoThemes: [...state.autoThemes.entries()].map(([sel, c]) => ({ selector: sel, ...c })),
      context: getContext(),
      markers: {
        profile:  document.querySelectorAll('[data-fw-profile]').length,
        avatar:   document.querySelectorAll('[data-fw-avatar]').length,
        avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
        frame:    document.querySelectorAll('[data-fw-frame]').length,
        banner:   document.querySelectorAll('[data-fw-banner]').length,
        pageBg:   document.querySelectorAll('[data-fw-page-bg]').length,
      },
      ruleStyles: (document.getElementById('fw-rule-styles')?.textContent || '').slice(0, 400),
      vars: {
        avatar:     getComputedStyle(document.documentElement).getPropertyValue('--avatar').slice(0, 40),
        avatarFrame:getComputedStyle(document.documentElement).getPropertyValue('--avatar-frame').slice(0, 40),
        banner:     getComputedStyle(document.documentElement).getPropertyValue('--banner').slice(0, 40),
        wallpaper:  getComputedStyle(document.documentElement).getPropertyValue('--wallpaper').slice(0, 40),
        userAvatar: getComputedStyle(document.documentElement).getPropertyValue('--user-avatar').slice(0, 40),
        userFrame:  getComputedStyle(document.documentElement).getPropertyValue('--user-frame').slice(0, 40),
      },
    }),
    diagnose() {
      const found = findProfileAvatar();
      return {
        ctx: getContext(),
        found: {
          link:      !!found,
          frame:     !!found?.frame,
          imgAvatar: !!found?.imgAvatar,
          wrapper:   !!found?.wrapper,
        },
        markers: {
          profile:  document.querySelectorAll('[data-fw-profile]').length,
          avatar:   document.querySelectorAll('[data-fw-avatar]').length,
          avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
          frame:    document.querySelectorAll('[data-fw-frame]').length,
        },
        ruleStyles: document.getElementById('fw-rule-styles')?.textContent || '',
      };
    },
  };
})();

/* Экспорт Fw в страницу: без этого Fw.diag()/Fw.reset()/Fw.debug() недоступны
 * из консоли DevTools — в песочнице Tampermonkey top-level const странице
 * не виден. unsafeWindow — реальное окно страницы; при @grant none или прямой
 * вставке скрипта это просто window. При дубле-запуске не перезаписываем
 * экспорт работающего экземпляра. */
try {
  if (!Fw.__duplicate) {
    const __target = (typeof unsafeWindow !== 'undefined') ? unsafeWindow
                   : (typeof window !== 'undefined' ? window : globalThis);
    __target.Fw = Fw;
  }
} catch (e) { /* не экспортировалось — сниппет диагностики сообщит об этом */ }

/* ============================================================
 *  THEMES
 * ============================================================ */
const THEMES_DATA = {
  main: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/379/4b14b05c6a5bbd2dedac114a527001ffef2fd9ad.webp',
    banner:      'https://mirai.senkuro.net/collectibles/41/58dfe0c91fd90edf2ae193cd84de1b7f69950273_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/56/023237e6c293d942cec4a8de2261f809bbd686a9_1920.webm',
    integrateBanner: false,
  },
  shrek: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/399/8af1120d3999d3208acd60c8c35cff2cbbab1a93.webp',
    banner:      'https://mirai.senkuro.net/collectibles/354/e5daf506564fe845d7cb1d6902e0891357ba4c35.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/279/420d51c41e20b869ee0fb7eb13cc082fbc4c13c1_1920.webm',
    integrateBanner: false,
  },
  cute_violet: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/411/5b3eeb6cac4de2e462c27c9042dc4fc33a250d11.webp',
    banner:      'https://mirai.senkuro.net/collectibles/353/e75d9d6492dda57839e7f1e81c15f3cdf0ba476c.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/290/29d778ff773cd9d6072144a8f9500f63133cf545_1920.webm',
    integrateBanner: false,
  },
  spiderman: {
    avatar:      'https://mirai.senkuro.net/collectibles/327/f8508b64f54835a7abdbd4730e466a3d59898f1e.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/440/1de53f9985b1308b55aef1a6f01cdb567fc839f4.webp',
    banner:      'https://mirai.senkuro.net/collectibles/299/256a4b7a95e2601d55021fbb9817801620d33af2_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/280/c363fa90dd0cb6eed7806124b3ab4bc3d46a6c6c_1920.webm',
    integrateBanner: false,
  },
  red: {
    avatar:      'https://i.pinimg.com/736x/25/ba/67/25ba678ba36a74bdc0d99b1ab81717df.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=e19bb859e4c75ea3ab2f2d64b0273534_l-8196710-images-thumbs&n=13',
    wallpaper:   'https://i.pinimg.com/originals/8d/b5/81/8db5811d5e570b00441fbe14484538ad.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  jane_doe: {
    avatar:      'https://mirai.senkuro.net/collectibles/185/feeb08d3018478556b351e0703e5a4d60dabe34b.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	jane_doe_full: {
    avatar:      'https://mirai.senkuro.net/collectibles/218/4841a26bb670062381e2f32c8db6f42f9b49ad20.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hot_vampire: {
    avatar:      'https://i.pinimg.com/236x/1c/0a/96/1c0a962a38fe640f2bf8b9100808dd79.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://sun9-45.vkuserphoto.ru/s/v1/ig2/YwpuljJQjxSlNrWl6IfZUVDdVOkPtAFnuzFxUcZA6kDsSzpcjqyPIBp-B-J3whYh3Yh2obpIsN8Zody5LtEpgNjB.jpg?as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x304,640x360,720x405,1080x607,1280x720,1440x810,2560x1440&cs=2560x0&from=bu&quality=95',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  violet_hacker: {
    avatar:      'https://cdn.fastcup.net/logos/teams/182994_89fn07do0.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/238/6c53efbf1c258418a1a131cf37dce1ade65fed20.webp',
    banner:      'https://yandex-images.clstorage.net/JT50K1Z86/3e67452znL/xRrlrbPnwPdb6SBpo8ZkrBktV7BZ7H1gkSd59JK0SmNeBIgHr_4p_C1721_NoydCiJ4y0z7Ia1PhMteAdtkin4VMpv_zuYf3Xv1rY-_caLwMYUrzQ_4lbKccBdC2imMEJCb4fOD5cfstN8cY3sQeBrCxSrcP8Q404xKzlFW7XMzBLcW4tNeJzkb2QXS70mqPOUddhXS6dRmrGh3VgZRnOwUDy2Lf9n36DBuoDePTF3a4snOtDf45Luk6jJZ1vHzo0RHJo5HClPhpz01Cj8p5rxFIcqBqkHIZuic287GlRjAmMeBj8N9v-SkjoBLi9yJ8p6t5lzTSEQzgAqCbY5tk-vsN-aSjwqjjUu5lQLv7WqUwbmG9e5pOHqAHHfujrGsMAgbBXtTvUekFC70P5_MWaoyObpI-zhUv_BK3vFaCZe3lCumvqN-7yVP8b0SM7mmeG0hcgUOFUjyAAS3iuJZOGQggyGP17GX0Gw24HMTOLFWfjGixEsY0LsIrl7RUmX3a2DbVoLDYh-tX8ntAj8xlijhEfpt9lVomkAstxqe6eDkVMcle__t9yQk2pyTAyTZlja9FqzLFMBflFoiQQqVl8uAX2qCo9Z7KRdF3fqDbVL8sdHCcR5pANI0iCPytoEUOOSn-R-n6bd4dJJk52fgKX5K4VoEIzxQC6z6xi0KiWP7SOd-ZmNO721rDYH6Xx0mTCWhUk1qBfCizMjTroL5WER4k3GTp-VLaJiKkEuHsLV6ugnOCBOcAKdUgr7RJulL53TfbtbbxpspJ93lYkt5VrTFSUbZjtHsmry8n3Z2lTzMOKOVl7vpH2iY6oDvk1wxnhLNKqSzqKDjoAYScQJ5O0Ng524O09ojwfMhBdaTQZIY5dFeNb5N8Bqs6NMGRjWI7DiT2ZffobvU5P7Er7dkXU6u5ZpIZ_TgP4BSPvXGtWf_5C9uJt8W92Gj-S0Gr7HCvKlBQgmiMXRKJIgHXhr8',
    wallpaper:   'https://sun9-72.vkuserphoto.ru/s/v1/ig2/YudmsCE7o96dpDoigkDQdRPM50cOSJD8lr74r23C_ySlDD8aaxErH7QR56dLLUxZRrpOLPQEpYKlVWhg0Znh3bUQ.jpg?quality=95&as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x303,640x360,720x405,1080x607,1280x719,1440x809,1600x899&from=bu&u=tRa_Lf5eH2FnxG_6Ae2WePI8-YpLHF7hhFvsIdszVuE&cs=1600x0',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://i.pinimg.com/474x/4f/00/f9/4f00f9b2fc9a95033b63c58c8c601ee9.jpg',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you2: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=3bf7f10099aa804db24712799729a15f_l-5888104-images-thumbs&n=13',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	violet_zlo: {
    avatar:      'https://mirai.senkuro.net/collectibles/427/af1b29d1876d810f8f8f5312c65eadafeb4928d3.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=587eda26fdf97af83adc76e5efe12fad548f26dd-5294555-images-thumbs&n=13',
    wallpaper:   'https://mirai.senkuro.net/collectibles/290/29d778ff773cd9d6072144a8f9500f63133cf545_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hellowin: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/438/4614c138ffdf3c52ac3e179437c466cd2f640b9a.webp',
    banner:      'https://mirai.senkuro.net/collectibles/444/683c6f037bbe64ae0a6eafb150584161970b7c19.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/53/8bddbafc1c5bfdfbb77eb478df6a08651800b34e_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  neon: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/247/c641a61d87dd84cdeeced56708c0fd12d13eb034.webp',
    banner:      'https://mirai.senkuro.net/collectibles/67/0d65707807cc90c3cc3ef093dcf56df4c88c7068_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/2/4e25fec55be964d04633e724db6bb317cefc2c1b_1920.webm',
    integrateBanner: false,
  },
  white: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/96/05c78024f1d1d28d9f57160baaadcd0deb90b08b.webp',
    banner:      'https://mirai.senkuro.net/collectibles/351/c8bca7aaa99b514bbc86423708a9d9c6113b5d24.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/64/79e730b65d617b74722ce0d52189523eebb2fc72_1920.webm',
    integrateBanner: false,
  },
  late: {
    avatar:      'https://mirai.senkuro.net/collectibles/106/3069871afd450aaf002ab641d3012d9a0b962b9f.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/52/2c3de258e816f9b97afe217c5d2cfd15ad9135ea_1920.webm',
    integrateBanner: true,
  },
	adept: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: true,
  },
	adept_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: false,
  },
	podsos: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: true,
  },
	podsos_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: false,
  },
};

/*
Забаненные:
brutal_dick (предположительно стал: yakuza)
*/

/* ============================================================
 *  BOOTSTRAP 
 * ============================================================ */
Fw
  .registerThemes(THEMES_DATA)
  .setSelf('192400650171074054')
  .selfTheme('violet_zlo', 'all')
  .globalParts(['avatar', 'avatarFrame', 'banner', 'wallpaper'])
	.rule('late', 'late', 'all', [], 'LATE')
	.ruleset('adept', 'all', {
    shiruho: 'Zarnoe',
    negezor: 'Negezor',
    phantom: 'Phantom',
	})
	.ruleset('adept_no_banner', 'all', {
    deeaz: '𝗗𝗲𝗲𝗮𝗭',
    senkurosama: 'Senkuro Sama',
	})
  .replacecards({
    'baiafw-hayes-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/4db778cc4de6de8ccd86cce7fb782f23bdf08e3c.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'trk-nine-tailed-fox-c': {
    	name: 'Агнес Тахеон',
      img:  'https://mirai.senkuro.net/cards/characters/55436693130678819/99e669d6cb7420789839b5efec0bbd7a48cb1b1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-wangnan-ja-b': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/21a6762475072975524e9cc7956f7e8933e22133.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'te-j-raosa-d': {
    	name: 'Хан Суён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/043d2e5c02830b8573e8db5fb2fd50274ebf8d4f.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'am-rezef-hill-b': {
    	name: 'Риас Гремори',
      img:  'https://mirai.senkuro.net/cards/characters/55436689297084963/89adb699cd831745738174d255800746a4f28f18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tp-ja-hyun-a': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/3d06fe45bb4ff87c4ad06a142e263dea6a9502ab.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-raora-panthera-c': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/e27a44c8d60ed7d85e565bd4a15f389445e05cbc.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-shio-howl-d': {
    	name: 'Эллис фон Атараксия',
      img:  'https://mirai.senkuro.net/cards/characters/46793276925169814/7801fce80ce86bb8b13c37cbba8ab4e05f9d14ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dfd-chris-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/db040c50deb8c01c144a94f1075a5455aac6c2b4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'bumgd-shickler-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/8e83ee5a15c0af82920489b58ad24bd880beafb2.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tl-jeongyu-yoo-d': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/279e34b6c64dc406b8a3d30a670bd2e6b2f75eb6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'jbh-rudiger-winterwald-d': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/67795aa50e4b119e272a2580a8547a65dc49efc0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'hnr-sheska-f': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/5acb707c3c6a892f407722a77c679c7d970fe116.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'eisnw-raffael-de-baldassar-c': {
    	name: 'Мусаши',
      img:  'https://mirai.senkuro.net/cards/characters/59342567149461309/7811bf80a36728a503159b69ff066c4594985300.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmtba-enzy-d': {
    	name: 'Мио Хаймия',
      img:  'https://mirai.senkuro.net/cards/characters/209339415225452039/17d35f23cb8db509a50b0237f491b7962379898e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-yorktown-d': {
    	name: 'Тэль',
      img:  'https://mirai.senkuro.net/cards/characters/82559199631961622/545e3f347baae35530601576418d4d72e264e172.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gmt-cheongsu-d': {
    	name: 'Син Хэ Ин',
      img:  'https://mirai.senkuro.net/cards/characters/169041903982038238/f8f0ab983e6d274885f2b8baac9e475475a3ad92.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'nng-jihyuk-yoo-d': {
    	name: 'Химико Тога',
      img:  'https://mirai.senkuro.net/cards/characters/52663565831697143/7fc01dc14c765049f5d25827646ef8e9cca848c5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'uebej-layla-llewellyn-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/bb4773aad7c05417ee841f1e2da2b02779090275.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sg-hansol-pi-f': {
    	name: 'Хомура Акэми',
      img:  'https://mirai.senkuro.net/cards/characters/46789289417134230/bf423530740ae07772f60a567ebeef3f1afd9fda.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbctma-ellen-artorius-d': {
    	name: 'Сильфиетта',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542137891/a801904f78abd87665deec664e8c59504cf4ee7d.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-air-shakur-d': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/be0d54bc052e13714d445f436e29ab208e7eed18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tdral-diavel-f': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/d178177a7c3d0b61ee7b164d2b9c488d178a46c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tlisbam-claude-dian-bister-f': {
    	name: 'Ютия Блудиа',
      img:  'https://mirai.senkuro.net/cards/characters/211368776854160903/236e82a7e3cecf7e17b321bfbf659353908ba4f7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbnw-ha-ru-f': {
    	name: 'О Кан У',
      img:  'https://mirai.senkuro.net/cards/characters/72620113135726102/5698d6ebab3eb0b267946e1afbf570b197e2e7a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ygstm-nadrika-f': {
    	name: 'Таня Дегуршафф',
      img:  'https://mirai.senkuro.net/cards/characters/55436691348820515/433807ddef1c4d543cf98ce1a0ddfef6295457b7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'l-yeonwoo-kim-d': {
    	name: 'Киётака Аянокоджи',
      img:  'https://mirai.senkuro.net/cards/characters/53314972817591898/b02ac84e5526db661ef96d8e62a441988e35fcd5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-maruzensky-f': {
    	name: 'Крул Цепеш',
      img:  'https://mirai.senkuro.net/cards/characters/46790528330649750/d6e94d4358912093d1168b5d5f041e751a2f5460.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-nekomata-okayu-9tif-f': {
    	name: 'Резе',
      img:  'https://mirai.senkuro.net/cards/characters/46792334632833174/30aec93579edd00206f075678bd584251df9ff73.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gi-barbara-d': {
    	name: 'Хитори Гото',
      img:  'https://mirai.senkuro.net/cards/characters/55436693270598179/a5ba98c8c139948d53c47c8b35289cbd150beac7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-bismarck-d': {
    	name: 'Юмэко Джабами',
      img:  'https://mirai.senkuro.net/cards/characters/46790780425097366/10fa1d252f14418a1c18545001abb9e72828a255.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'vs-tae-ho-lee-c': {
    	name: 'Роберт Эдвард О. Спидвагон',
      img:  'https://mirai.senkuro.net/cards/characters/52660752946885367/7a3cceed55f80606da57cb1f4d9e1067642858c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dg-sitri-f': {
    	name: 'Лэйн Ивакура',
      img:  'https://mirai.senkuro.net/cards/characters/55436687587775011/e779606ba9724df29337e75906d75d4402d6f399.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tb-sae-hie-f': {
    	name: 'Пэк Сахон',
      img:  'https://mirai.senkuro.net/cards/characters/241229685910947382/81f6519077b309d72ba69fb5231218d1711cf7e0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tgd-ira-choi-f': {
    	name: 'Ким Едам',
      img:  'https://mirai.senkuro.net/cards/characters/252391249468868097/ce567a3495343a76f230473b4831afdad9fd7d65.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-gawr-gura-f': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/fa650edb69f206318d0197dba44abcfb54dd4f13.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'mis-mino-han-f': {
    	name: 'Хан Су Ён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/b071f4ba4b31d11ec8e0f00e9fb43d37011f4e1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ikaap-park-sihoo-f': {
    	name: 'Юрнет Сид',
      img:  'https://mirai.senkuro.net/cards/characters/82559198474333718/489ee7a1cca64b68b709180b45b7e91c7be2c633.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ar-yon-ran-seo-f': {
    	name: 'Ая Сямэймару',
      img:  'https://mirai.senkuro.net/cards/characters/54589345616632632/19693eeeeb497e3ee66d2347e6e1248890c1a387.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sr-mihui-yang-f': {
    	name: 'Шикибу Мурасаки',
      img:  'https://mirai.senkuro.net/cards/characters/102883845497424482/72b6d146727d1502b648af89d640bc6ae3b52e09.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-vincente-f': {
    	name: 'Вира',
      img:  'https://mirai.senkuro.net/cards/characters/247576421898717794/496200dc40ca9750fa1897f1ff6769e99c7a1b00.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    
    // Осколки:
    'sna-terryl-rihan-c': {
    	name: 'Сваллоу',
      img:  'https://mirai.senkuro.net/cards/characters/200207253410694713/d809acf2a8f9e3971e11758500f2f73d37f55c99.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-licia-shelman-d': {
    	name: 'Маганэ Чикуджоин',
      img:  'https://mirai.senkuro.net/cards/characters/55436691738366499/4bb71ebe101807830a3a8164ee4015c11676a436.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'lotnb-ha-seol-eun-a': {
    	name: 'Шираками Фубуки',
      img:  'https://mirai.senkuro.net/cards/characters/55436692835766819/d188a9bdfa4fea3447fb3242f98ac005545ec1d6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'egh-fjord-barrat-d': {
    	name: 'Макима',
      img:  'https://mirai.senkuro.net/cards/characters/46792326596546710/81c62ad7b695cff885b041b1e65bd6bde92cfb98.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'fc3-ba-ram-gi-c': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/567d159cdd7057848b530815b8a95b9bb8035a88.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'smn-t-bone-d': {
    	name: 'Рёмен Сукуна',
      img:  'https://mirai.senkuro.net/cards/characters/46792054151336086/b00e50c2c4113566563d383444d6f95a4a7779b3.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'wb-min-woo-yoon-d': {
    	name: 'Зеро Ту',
      img:  'https://mirai.senkuro.net/cards/characters/46791893375275158/c1b74963b1d6904147f1d297b464b8354c98a9ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-taihou-d': {
    	name: 'Велкист',
      img:  'https://mirai.senkuro.net/cards/characters/238765471577425455/8e23efbe190eb9fb881f9b41847348cbaab840dd.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ych-joshua-sanders-d': {
    	name: 'Легин',
      img:  'https://mirai.senkuro.net/cards/characters/254130708455507510/6df0d047b8afb17bff16a4905baa0b541decd8a6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tfvotda-asen-adel-b': {
    	name: 'Аквамарин Хосино',
      img:  'https://mirai.senkuro.net/cards/characters/55436692864537123/8c55ba7afa449a94c839a79976f41dc701dbb4a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'irywitlym-elisa-di-lapelsia-d': {
    	name: 'Алукард',
      img:  'https://mirai.senkuro.net/cards/characters/52660272984290039/b521a02451686e66906243b23d078e453793bfb4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmhjbg-chungwoo-ryu-d': {
    	name: 'Рокси Мигурдия',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542268963/5c78bfa94c4d49eff85c5db7483382bca56dbbdf.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
  });
})();

(() => {
/* ============================================================
 *  FRAMEWORK
 * ============================================================ */
const Fw = (() => {
  /* ── Защита от двойного запуска ─────────────────────────────
   * Если включены ДВЕ версии скрипта (старая + новая одновременно),
   * они воюют за один DOM: одна ставит маркеры/баннер, вторая их
   * сносит (el.remove(), безусловный unmarkProfile) — и оба
   * экземпляра кормят свои MutationObserver → applyCurrent
   * крутится 60 раз/сек и грузит процессор. DOM-маркер ставится
   * СИНХРОННО, поэтому второй экземпляр (даже в другом изолированном
   * мире юзерскриптов) видит его и не стартует.
   * В Tampermonkey должна быть включена только ОДНА версия. */
  if (document.getElementById('fw-instance-guard')) {
    console.warn('[fw] Уже работает другой экземпляр этого скрипта — этот запуск отключён. '
      + 'Оставь в Tampermonkey только одну версию (старые отключи/удали).');
    return { __duplicate: true };
  }
  try {
    const guard = document.createElement('div');
    guard.id = 'fw-instance-guard';
    guard.style.display = 'none';
    (document.head || document.documentElement).appendChild(guard);
  } catch (e) { /* documentElement существует всегда */ }

  /* Статичные правила, без которых механизм баннера ломается: Vue при
   * перерисовке может затереть наш inline display:none у спрятанного
   * баннера (сброс style-атрибута) — дублируем скрытие CSS-правилом
   * по data-атрибуту. */
  function ensureCoreStyles() {
    let el = document.getElementById('fw-core-styles');
    if (el) return;
    el = document.createElement('style');
    el.id = 'fw-core-styles';
    el.textContent = '[data-fw-banner-hidden] { display: none !important; }';
    /* Если скрипт стартует раньше, чем появился <html> (например
     * @run-at document-start), documentElement ещё null — и appendChild
     * падал, обрывая весь фреймворк. В этом случае ждём DOMContentLoaded. */
    const host = document.head || document.documentElement;
    if (!host) {
      document.addEventListener('DOMContentLoaded', ensureCoreStyles, { once: true });
      return;
    }
    host.appendChild(el);
  }
  ensureCoreStyles();

  const PARTS = ['avatar', 'avatarFrame', 'banner', 'wallpaper'];
  const PRESETS = {
    all:      PARTS.slice(),
    profile:  PARTS.slice(),
    cosmetic: ['avatar', 'avatarFrame'],
    none:     [],
  };

  /* Селекторы внутри <a>, по которым сажаем аватар/фрейм — покрывают и профиль, и списки */
  const AVATAR_SELECTORS = ['.avatar-pic img', '.avatar-wrapper__img img'];
  const FRAME_SELECTORS  = ['.avatar-frame img'];

  const state = {
    selfHandle: null,
    themes:     {},
    rules:      new Map(),                       // handle -> { theme, parts, extraHrefs?, alt? }
    cardReplaces: new Map(),                     // slug   -> { name?, img? }
    pageBackgrounds: new Map(),        // key = selector, value = { repurl, url }
    autoThemes: new Map(),                       // selector -> { integrate, nointegrate, parts }  (setuserstheme)
    globalParts: PARTS.slice(),                  // что применять на не-профильных
    debug: false,                                // подробный лог: Fw.debug(true)
    selectors: {
      profileAvatarLink: '.client-panel__avatar',   // <a> с аватаром в шапке профиля
      banner: '.banner-wrapper .client-bg__cover, .client-top .client-bg__cover, img[alt$="\'s banner"]',
      wallpaper:         'video.wallpaper-wrapper-media',
    },
  };

  /* ---------- утилиты ---------- */
  const isVideo = (u) => /\.(webm|mp4|mov|m4v|ogv)(\?.*)?$/i.test(u);
  const isImage = (u) => {
    if (!u || isVideo(u)) return false;
    return /\.(jpe?g|png|webp|gif|avif|bmp|svg)(\?.*)?$/i.test(u)
        || !/\.\w{2,5}(\?.*)?$/i.test(u);
  };
    /* ---------- сопоставление URL с текущим путём ----------
   *  repurl: '*'  | '/path' | 'https://site/path' | [ ... ]
   *  '*'                     → всегда true
   *  '/users/@192...'        → совпадает с pathname (и его подстраницами)
   *  'https://site/users/…'  → берём только pathname, сравниваем так же
   */
  function urlMatches(repurl, pathname) {
    if (!repurl || repurl === '*') return true;
    const urls = Array.isArray(repurl) ? repurl : [repurl];
    const norm = (u) => {
      if (u === '*') return '*';
      let p = u;
      try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) p = new URL(u).pathname; } catch {}
      if (!p.startsWith('/')) p = '/' + p;
      return p.replace(/\/+$/, '') || '/';
    };
    const cur = pathname.replace(/\/+$/, '') || '/';
    for (const u of urls) {
      const p = norm(u);
      if (p === '*') return true;
      if (cur === p) return true;
      if (p !== '/' && cur.startsWith(p + '/')) return true;  // подстраницы
    }
    return false;
  }
  /* Диагностика (Fw.diag()): observed — сколько мутаций увидел наблюдатель,
   * applies — сколько прогонов прошло, lastApplyMs — длительность прогона.
   * Если applies растёт пропорционально observed без действий пользователя —
   * где-то самокормление наблюдателя, ищем незащищённую запись в DOM. */
  const stats = { applies: 0, observed: 0, lastApplyAt: 0, lastApplyMs: 0 };

  /* Кэш CSS-переменных: пишем в style ТОЛЬКО реальные изменения.
   * Безусловная запись на каждый прогон давала мутации →
   * observer → applyCurrent → мутации — вечный цикл 60 раз/сек. */
  const cssVars = new Map();
  const setVar = (n, u) => {
    if (cssVars.get(n) === u) return;
    cssVars.set(n, u);
    document.documentElement.style.setProperty(`--${n}`, `url("${u}")`);
  };
  const delVar = (n) => {
    if (!cssVars.has(n)) return;
    cssVars.delete(n);
    document.documentElement.style.removeProperty(`--${n}`);
  };

    /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ПРАВИЛ
   *  Для каждого .rule(handle, ...) генерируем CSS, который ловит
   *  этого пользователя в ЛЮБОМ месте документа — профиль, друзья,
   *  чаты, упоминания — и подставляет КОНКРЕТНЫЙ URL из темы.
   * ============================================================ */
  /* Стили правил: пересобираем ТОЛЬКО когда правила менялись.
   * textContent у <style> всегда даёт childList-мутации и сбрасывает
   * весь CSS документа — записывать его каждый прогон нельзя. */
  let ruleStylesDirty = true;
  const invalidateRuleStyles = () => { ruleStylesDirty = true; };
  function syncRuleStyles() {
    if (!ruleStylesDirty) return;
    ruleStylesDirty = false;

    let el = document.getElementById('fw-rule-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-rule-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    for (const [handle, rule] of state.rules) {
      if (handle === state.selfHandle) continue;              // себя не трогаем — у нас --avatar / --avatar-frame
      const theme = state.themes[rule.theme];
      if (!theme) continue;
      const parts = resolveParts(rule.parts, theme);

      // ── Якоря: как узнать пользователя в DOM ──
      //  - относительный href       (/users/late, /users/@late, /conversations/~...)
      //  - полный href              (https://senkuro.me/users/late)
      const hrefs = [
        `/users/${handle}`,
        `/users/@${handle}`,
        ...(rule.extraHrefs || []),
      ];
      const anchors = [];
      for (const h of hrefs) {
        anchors.push(`a[href="${h}"]`);       // точный относительный
        anchors.push(`a[href$="${h}"]`);      // полный URL, оканчивающийся на этот путь
      }

      // ── Аватар ──
      if (parts.includes('avatar') && theme.avatar) {
        const sels = [];
        for (const a of anchors) {
          for (const s of AVATAR_SELECTORS) sels.push(`${a} ${s}`);
        }
        // фолбэк для мест, где ссылка ведёт не на профиль (превью в друзьях на твоём профиле,
        // тултипы, hover-карточки) — ловим по alt == display name
        if (rule.alt) sels.push(`img[alt="${rule.alt}"]`);

        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatar}") !important;\n  object-fit: cover !important;\n}`);
      }

      // ── Рамка ──
      if (parts.includes('avatarFrame') && theme.avatarFrame) {
        const sels = [];
        for (const a of anchors) {
          for (const s of FRAME_SELECTORS) sels.push(`${a} ${s}`);
        }
        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatarFrame}") !important;\n  object-fit: contain !important;\n}`);
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

/*  pageBackground(selector, repurl, url)
 *    repurl: путь | '*' (как в urlMatches) плюс спец-скоуп '@pages' —
 *            ВСЕ не-профильные страницы (главная, каталог, гильдии...).
 *            Профили не затрагиваются — у каждого пользователя своя тема.
 *    url:    ссылка на картинку ИЛИ '@self' — обои своей темы; разрешаются
 *            на каждый прогон, так что смена темы меняет и фон.
 *    Видео в background не положить: '@self' с видео идёт через наш
 *    постоянный слой applyWallpaperVideo (data-fw-wp-active).
 *  Пока фон активен на текущем пути, на <html> стоит атрибут
 *  data-fw-page-bg-active — зацепка для CSS (спрятать видео-обои сайта). */
function applyPageBackgrounds() {
    const pathname = location.pathname;
    const isProfile = /^\/users\/@?[^/?#]+/.test(pathname);
    const isSelfProfile = getContext().kind === 'self';
    let bgVideoUrl = null;
    const selfRule  = state.rules.get(state.selfHandle);
    const selfWallpaper = (selfRule && state.themes[selfRule.theme]?.wallpaper) || null;

    let anyMatch = false;

    for (const [selector, rule] of state.pageBackgrounds) {
        const match = rule.repurl === '@pages' ? !isProfile
                    : urlMatches(rule.repurl, pathname);
        if (match) anyMatch = true;

        // '@self' → обои своей темы. Только на своём профиле:
        // обои не должны расползаться по главной и чатам.
        const url = (rule.url === '@self')
          ? (isSelfProfile ? selfWallpaper : null)
          : rule.url;

        const els = document.querySelectorAll(selector);
        els.forEach(el => {
            if (match && url && !isVideo(url)) {
                // пишем только если нашего фона нет (или SPA его затёр);
                // сравниваем с РАЗРЕШЁННЫМ url — '@self' сам по себе в style не попадает
                if (el.dataset.fwPageBg === '1' && el.style.cssText.includes(url)) return;
                el.style.setProperty(
                    'background',
                    `url("${url}") center / cover no-repeat`,
                    'important'
                );
                el.dataset.fwPageBg = '1';
            } else if (el.hasAttribute('data-fw-page-bg')) {
                el.style.removeProperty('background');
                el.removeAttribute('data-fw-page-bg');
            }
        });

        if (match && url && isVideo(url)) bgVideoUrl = url;
    }

    // зацепка для CSS: прятать родные видео-обои сайта, когда наш фон активен
    const html = document.documentElement;
    if (anyMatch) { if (!html.hasAttribute('data-fw-page-bg-active')) html.setAttribute('data-fw-page-bg-active', ''); }
    else html.removeAttribute('data-fw-page-bg-active');

    return bgVideoUrl;
  }

  /* ── Слой обоев: одно решение на прогон ────────────────────────────
   *  Раньше applyWallpaper() гасил слой, а applyPageBackgrounds() снова
   *  его зажигал — на КАЖДЫЙ applyCurrent. Итог: display:none/block
   *  (и перезагрузка видео) — мигание. Теперь решение принимается один
   *  раз и применяется один раз.                                      */
  function setWallpaperLayer(url) {
    const want = url || null;
    if (want === wpWanted) return;        // ничего не изменилось — не трогаем DOM
    wpWanted = want;
    if (want) applyWallpaperVideo(want);
    else clearWallpaperVideo();
  }

  function clearRuleStyles() {
    const el = document.getElementById('fw-rule-styles');
    if (el) el.textContent = '';
  }
  
      /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ДЛЯ КАРТОЧЕК (replacecards)
   *  repurl задаёт, где применять замену:
   *    '*'                     — везде
   *    '/users/@192...'        — только на этой странице (и её подстраницах)
   *    'https://site/…'        — то же, берётся только pathname
   *    [ '/users/@…', '/cards/…' ] — несколько путей
   *  Если repurl не задан — считается '*' (обратная совместимость).
   * ============================================================ */
  /* Стили карточек: пересборка только при изменении правил
   * или смене пути (repurl скоупит по pathname). */
  let cardStylesDirty = true;
  let cardStylesPath = null;
  function syncCardStyles() {
    const path = location.pathname;
    if (!cardStylesDirty && cardStylesPath === path) return;
    cardStylesDirty = false;
    cardStylesPath = path;

    let el = document.getElementById('fw-card-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-card-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    const pathname = location.pathname;

    for (const [slug, data] of state.cardReplaces) {
      if (!slug) continue;
      if (!urlMatches(data.repurl, pathname)) continue;     // ← скоуп по repurl

      const href    = `/cards/${slug}`;
      const anchors = [`a[href="${href}"]`, `a[href$="${href}"]`];

      // ── Картинка ──
      if (data.img) {
        const sels = anchors.map(a => `${a} img`);
        out.push(`${sels.join(',\n')} {\n  content: url("${data.img}") !important;\n}`);
      }

      // ── Название (только в модалке превью коллекции) ──
      if (data.name) {
        const safeName = String(data.name)
          .replace(/\\/g, '\\\\')
          .replace(/'/g, "\\'");

        const spanSels  = anchors.map(a => `.modal-coll-card__inner ${a} .card-name > span:first-child`);
        const afterSels = spanSels.map(s => `${s}::after`);

        out.push(`${spanSels.join(',\n')} {\n  font-size: 0 !important;\n}`);
        out.push(
          `${afterSels.join(',\n')} {\n` +
          `  font-size: 1.4rem !important;\n` +
          `  content: '${safeName}' !important;\n` +
          `}`
        );
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

  function clearCardStyles() {
    const el = document.getElementById('fw-card-styles');
    if (el) el.textContent = '';
  }

  /* ============================================================
   *  БАННЕР — работаем с ЖИВЫМ элементом сайта, узлы не подменяем
   *
   *  Почему нельзя заменять элемент через replaceWith и
   *  восстанавливать его из outerHTML-снапшота (старый вариант):
   *  SPA держит ссылку на свой узел. После replaceWith он
   *  продолжал обновлять уже удалённый <img>, поэтому его
   *  собственный баннер больше не подставлялся, а снапшот,
   *  снятый на ПРЕДЫДУЩЕЙ странице (твоём профиле), навсегда
   *  оставался в DOM — отсюда «мой баннер и мой alt» на чужих
   *  профилях.
   *
   *  - тема-картинка → меняем только src у живого <img>: при
   *    навигации SPA сам выставит правильные src/alt баннера
   *    нового владельца профиля.
   *  - тема-видео    → живой <img> прячем (display:none), рядом
   *    вставляем свой <video>; узел сайта остаётся в DOM и
   *    продолжает обновляться SPA.
   *  - clearBanner   → убирает только СВОИ элементы, снимает
   *    прячет-маркеры. НИКАКИХ восстановлений из снапшотов.
   * ============================================================ */
  function unhideBannerBase(base) {
    if (!base || !base.dataset.fwBannerHidden) return;
    base.style.display = base.dataset.fwBannerPrevDisplay || '';
    delete base.dataset.fwBannerHidden;
    delete base.dataset.fwBannerPrevDisplay;
  }

  function hideBannerBase(base) {
    if (!base || base.dataset.fwBannerHidden) return;
    base.dataset.fwBannerPrevDisplay = base.style.display || '';
    base.style.display = 'none';
    base.dataset.fwBannerHidden = '1';
    delete base.dataset.fwBannerApplied;
  }

  function clearBanner() {
    delVar('banner');

    // убираем только СВОИ вставленные элементы
    document.querySelectorAll('[data-fw-banner-applied]').forEach(el => {
      if (el.tagName === 'VIDEO' || el.dataset.fwBannerForeign === '1') el.remove();
      else delete el.dataset.fwBannerApplied;    // живой img сайта — только снимаем маркер
    });

    // возвращаем спрятанные нами элементы сайта (src НЕ трогаем —
    // при навигации SPA сам поставит баннер текущей страницы)
    document.querySelectorAll('[data-fw-banner-hidden]').forEach(unhideBannerBase);
  }

  function applyBanner(url) {
    if (!url) return clearBanner();

    const wantVid = isVideo(url);

    // наш след от прошлого применения (может висеть и на живом img сайта)
    let ours = document.querySelector('[data-fw-banner-applied]');
    if (ours && !ours.isConnected) { ours.remove(); ours = null; }

    // Vue мог пересоздать родной баннер (поллинг, перерисовка): новый <img>
    // появляется ВИДИМЫМ, а быстрые пути ниже его не прячут — до медленного
    // прогона (для видео-темы — навсегда) рядом с нашим баннером торчит
    // родной. Прячем «беглецов» сразу; записи идемпотентны и observer
    // (childList) не кормят.
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el === ours || el.dataset.fwBannerHidden) continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      hideBannerBase(el);
    }

    // ── 1. Быстрые пути: тип баннера совпадает с уже установленным ──
    if (ours && wantVid && ours.tagName === 'VIDEO') {
      if (ours.dataset.fwBannerApplied !== url) {
        ours.dataset.fwBannerApplied = url;
        ours.src = url;
        ours.load();
        playWhenReady(ours);
      }
      delVar('banner');
      return;
    }
    if (ours && !wantVid && ours.tagName === 'IMG') {
      // правим ТОЛЬКО src — узел остаётся родным для SPA
      if (ours.getAttribute('src') !== url) ours.setAttribute('src', url);
      if (ours.dataset.fwBannerApplied !== url) ours.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // ── 2. Смена типа / первый запуск ──
    if (ours && (ours.tagName === 'VIDEO' || ours.dataset.fwBannerForeign === '1')) {
      ours.remove();                            // наш старый вставленный элемент
      ours = null;
    }

    // база: спрятанный нами элемент сайта или живой баннер по селектору.
    // СВОИ вставки (integrated-баннер) базой быть не могут: они стоят первыми
    // в .client-top, querySelector находил их раньше живого баннера сайта,
    // видеобаннер вставлялся ВНУТРЬ integrated-блока и удалялся вместе с ним
    // в applyIntegratedBanner — у пользователей со своим фото-баннером
    // видеобаннер так и не появлялся.
    let base = null;
    for (const el of document.querySelectorAll('[data-fw-banner-hidden]')) {
      if (el.isConnected && !el.closest('[data-fw-integrated-banner]')) { base = el; break; }
    }
    if (!base) {
      for (const el of document.querySelectorAll(state.selectors.banner)) {
        if (el.dataset.fwBannerHidden) continue;
        if (el.closest('[data-fw-integrated-banner]')) continue;
        if (el.tagName === 'IMG' || el.tagName === 'VIDEO') { base = el; break; }
      }
    }
    if (!base) return;                          // баннера в DOM нет — нечего менять

    if (wantVid) {
      const v = document.createElement('video');
      if (base.className) v.className = base.className;
      if (base.getAttribute('style')) v.setAttribute('style', base.getAttribute('style'));
      Object.assign(v, { autoplay: true, loop: true, muted: true, playsInline: true, preload: 'auto' });
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.src = url;
      v.dataset.fwBannerApplied = url;
      base.parentNode.insertBefore(v, base.nextSibling);
      v.load();
      playWhenReady(v);
      hideBannerBase(base);                     // прячем, но НЕ удаляем
      delVar('banner');
      return;
    }

    // тема-картинка
    if (base.tagName === 'IMG') {
      unhideBannerBase(base);
      if (base.getAttribute('src') !== url) base.setAttribute('src', url);
      if (base.dataset.fwBannerApplied !== url) base.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // база — видео сайта: прячем его, рядом вставляем свой img
    const im = document.createElement('img');
    if (base.className) im.className = base.className;
    if (base.getAttribute('style')) im.setAttribute('style', base.getAttribute('style'));
    im.src = url;
    im.dataset.fwBannerApplied = url;
    im.dataset.fwBannerForeign = '1';
    base.parentNode.insertBefore(im, base.nextSibling);
    hideBannerBase(base);
    setVar('banner', url);
  }

  /* ============================================================
   *  ОБОИ — image через background: var(--wallpaper);
   *  video — СОБСТВЕННЫЙ постоянный <video>-слой.
   *
   *  Почему не свапать источник у родного
   *  video.wallpaper-wrapper-media (предыдущие варианты):
   *  Vue при каждой навигации пересоздаёт/перепатчит элемент —
   *  наш src сбрасывался, webm грузился заново, и на время
   *  загрузки оставался виден кадр родных обоев → «мигание» при
   *  кликах по nav bar.
   *
   *  Схема теперь: свой <video id="fw-wallpaper-video"> живёт
   *  ПОСТОЯННО (вне Vue) и переживает любые навигации. Показываем
   *  его (атрибут data-fw-wp-active на <html>) только когда кадр
   *  реально готов (loadeddata) — до этого видны родные обои,
   *  «пустого» кадра нет. Родной элемент сайта не трогаем вовсе —
   *  CSS прячет его, пока активен наш слой.
   * ============================================================ */
  function playWhenReady(v) {
    const go = () => { const p = v.play(); if (p && p.catch) p.catch(() => {}); };
    v.addEventListener('loadeddata', go, { once: true });
    setTimeout(go, 2000);                       // если событие уже проскочило
    go();
  }

  const wpLayer = { url: null };
  // ЖЕЛАЕМЫЙ слой обоев на текущий прогон. Меняется только когда меняется
  // решение (тема/фон), а не на каждом applyCurrent.
  let wpWanted = null;

  function ensureFwWpVideo() {
    let v = document.getElementById('fw-wallpaper-video');
    if (v && v.isConnected) return v;
    v = document.createElement('video');
    v.id = 'fw-wallpaper-video';
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('preload', 'auto');
    // ВАЖНО: живёт в <body> ВНЕ Vue-поддерева. Прежняя вставка «рядом с
    // .wallpaper-wrapper» ломала мобильную версию: Vue при перерисовке сносил
    // слой вместе с поддеревом, а applyWallpaperVideo по короткому пути
    // (wpLayer.url совпал) «оживлял» ПУСТОЙ элемент — на <html> висел
    // data-fw-wp-active при отсутствии src у видео (см. LATE_mobile.html).
    (document.body || document.documentElement).appendChild(v);
    return v;
  }

  function showFwWpVideo(v) {
    const html = document.documentElement;
    // setAttribute с тем же значением всё равно даёт мутацию — только переход
    if (!html.hasAttribute('data-fw-wp-active')) html.setAttribute('data-fw-wp-active', '');
    if (v.paused) playWhenReady(v);
  }

  function hideFwWpVideo(v) {
    // removeAttribute отсутствующего атрибута — no-op без мутации
    document.documentElement.removeAttribute('data-fw-wp-active');
    if (v && !v.paused) v.pause();
  }

  function applyWallpaperVideo(url) {
    const v = ensureFwWpVideo();

    // Показываем слой только когда файл реально загружен (loadeddata):
    // до этого видны родные обои сайта, "пустого" кадра нет.
    const show = () => {
      if (wpLayer.url !== url) return;          // пока грузили, тема сменилась
      showFwWpVideo(v);
    };

    // Тот же файл, что уже играет — НЕ перезагружаем: именно это убирает
    // мигание при навигации. Проверяем ИМЕННО src элемента, а не
    // wpLayer.url: wpLayer.url обнуляется в clearWallpaperVideo(), и
    // старая проверка приводила к перезагрузке видео (v.src=...; v.load())
    // на КАЖДЫЙ прогон — чёрный кадр = мигание.
    if (v.getAttribute('src') === url) {
      wpLayer.url = url;
      if (v.readyState >= 2) show();
      else v.addEventListener('loadeddata', show, { once: true });
      return;
    }

    wpLayer.url = url;
    v.addEventListener('loadeddata', show, { once: true });
    v.addEventListener('error', () => {
      if (wpLayer.url === url) console.warn('[fw] wallpaper: не загрузилось', url);
    }, { once: true });
    v.src = url;
    v.load();
  }

  function clearWallpaperVideo() {
    wpLayer.url = null;
    const v = document.getElementById('fw-wallpaper-video');
    if (v) hideFwWpVideo(v);
    // родные обои сайта не трогаем — Vue сам показывает актуальные
  }

  function applyWallpaper(url) {
    // НЕ трогаем видео-слой здесь: его включает/выключает setWallpaperLayer
    // в конце applyCurrent — один раз за прогон, по общему решению.
    if (!url) {
      delVar('wallpaper');
      document.documentElement.removeAttribute('data-wallpaper-kind');
      return;
    }
    if (isImage(url)) {
      if (document.documentElement.dataset.wallpaperKind !== 'image') {
        document.documentElement.dataset.wallpaperKind = 'image';
      }
      setVar('wallpaper', url);
    } else if (isVideo(url)) {
      document.documentElement.removeAttribute('data-wallpaper-kind');
      delVar('wallpaper');
    }
  }

  function clearWallpaper() {
    delVar('wallpaper');
    document.documentElement.removeAttribute('data-wallpaper-kind');
    clearWallpaperVideo();
  }
  
      /* ============================================================
   *  ИНТЕГРИРОВАННЫЙ БАННЕР (theme.integrateBanner === true)
   *  Только для чужих профилей (ctx.kind === 'user').
   *  По контракту: при integrateBanner === true родного баннера
   *  в DOM НЕТ — прятать нечего, ничего не скрываем.
   *
   *  Вставляет в .client-top ПЕРВЫМ элементом:
   *    <div class="banner-wrapper client-bg" data-fw-integrated-banner>
   *      <img src="..." alt="$username's banner" class="client-bg__cover" data-fw-banner>
   *    </div>
   *
   *  Пока активен — на <html> вешается data-fw-integrated-banner-active,
   *  чтобы CSS поправил margin-top у .container--wallpaper.
   * ============================================================ */
  function applyIntegratedBanner(theme, ctx) {
    const top  = document.querySelector('.client-top');
    const html = document.documentElement;

    if (!top) {
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    let el = top.querySelector('[data-fw-integrated-banner]');

    const eligible = ctx && ctx.kind === 'user'
      && theme
      && theme.integrateBanner === true
      && theme.banner
      && isImage(theme.banner);

    if (!eligible) {
      if (el) el.remove();
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    const rule    = state.rules.get(ctx.handle);
    const altText = (rule?.alt || ctx.handle) + "'s banner";

    if (!el) {
      el = document.createElement('div');
      el.className = 'banner-wrapper client-bg';
      el.setAttribute('data-fw-integrated-banner', '');
      el.innerHTML = '<img class="client-bg__cover" data-fw-banner="">';
      top.insertBefore(el, top.firstChild);      // именно первым элементом
    }

    const img = el.querySelector('img');
    if (img) {
      if (img.getAttribute('src') !== theme.banner) img.src = theme.banner;
      if (img.getAttribute('alt') !== altText)     img.alt = altText;
    }

    if (!html.hasAttribute('data-fw-integrated-banner-active')) {
      html.setAttribute('data-fw-integrated-banner-active', '');
    }
  }
  
    /* ============================================================
   *  ЭМОДЗИ-СТАТУС рядом с именем (только на своём профиле)
   *  Вставляет в .client-header > header ВТОРЫМ элементом:
   *    <span class="emoji-status"><img src="..." alt=""></span>
   *  Источник — theme.emoji. Если не задан — не вставляем.
   * ============================================================ */
  function applyEmojiStatus(theme, ctx) {
    const header = document.querySelector('.client-header > header');
    const existing = document.querySelector('[data-fw-emoji]');

    const eligible = ctx && ctx.kind === 'self'
      && theme
      && theme.emoji
      && isImage(theme.emoji);

    if (!eligible) {
      if (existing) existing.remove();
      return;
    }

    if (!header) return;

    let el = existing && existing.closest('.client-header > header') ? existing : null;
    if (!el) {
      el = document.createElement('span');
      el.className = 'emoji-status';
      el.setAttribute('data-fw-emoji', '');
      el.innerHTML = '<img alt="">';

      // вставить вторым элементом: сразу после <h1>, если он есть
      const h1 = header.querySelector('h1');
      if (h1 && h1.nextSibling) header.insertBefore(el, h1.nextSibling);
      else if (h1)               header.appendChild(el);
      else                       header.insertBefore(el, header.firstChild);
    }

    const img = el.querySelector('img');
    if (img && img.getAttribute('src') !== theme.emoji) img.src = theme.emoji;
  }

  /* ============================================================
   *  ПРОФИЛЬ — ищем .client-panel__avatar и его содержимое
   * ============================================================ */
  function findProfileAvatar() {
    const link = document.querySelector(state.selectors.profileAvatarLink);
    if (!link) return null;
    // селектор [alt=] — синтаксическая ошибка (бросает исключение и
    // ломает весь applyCurrent, если .avatar не найден)
    const avatar = link.querySelector('.avatar') || link.querySelector('.avatar-wrapper');
    if (!avatar) return null;
    return {
      link,
      avatar,
      frame:     avatar.querySelector('.avatar-frame img[alt="avatar frame"]'),
      imgAvatar: avatar.querySelector('.avatar-pic img:not([alt="avatar frame"])'),
      wrapper:   avatar.querySelector('.avatar-wrapper'),
    };
  }

  /* Маркер: атрибут стоит РОВНО на owner (или снят со всех при
   * owner = null). removeAttribute отсутствующего — no-op без
   * мутации, setAttribute — только если маркера ещё нет. Так
   * повторный прогон ничего не пишет и не кормит observer. */
  function setMarker(attr, owner) {
    document.querySelectorAll(`[${attr}]`).forEach(el => {
      if (el !== owner) el.removeAttribute(attr);
    });
    if (owner && !owner.hasAttribute(attr)) owner.setAttribute(attr, '');
  }

  function unmarkProfile() {
    setMarker('data-fw-profile', null);
    setMarker('data-fw-avatar', null);
    setMarker('data-fw-avatar-bg', null);
    setMarker('data-fw-frame', null);
    delVar('user-avatar');
    delVar('user-frame');
  }

  function markProfile(theme, parts) {
    const ctx = getContext();
    const active = theme && (ctx.kind === 'user' || ctx.kind === 'self')
      ? findProfileAvatar() : null;
    if (!active) return unmarkProfile();

    const { link, frame, imgAvatar, wrapper } = active;

    setMarker('data-fw-profile', link);

    // аватар: маркер на img, либо (если картинки нет) на wrapper-фолбэк
    if (parts.includes('avatar') && theme.avatar) {
      setVar('user-avatar', theme.avatar);
      setMarker('data-fw-avatar', imgAvatar);
      setMarker('data-fw-avatar-bg', imgAvatar ? null : wrapper);
    } else {
      delVar('user-avatar');
      setMarker('data-fw-avatar', null);
      setMarker('data-fw-avatar-bg', null);
    }

    // рамка
    if (parts.includes('avatarFrame') && theme.avatarFrame) {
      setVar('user-frame', theme.avatarFrame);
      setMarker('data-fw-frame', frame);
    } else {
      delVar('user-frame');
      setMarker('data-fw-frame', null);
    }
  }

  /* ============================================================
   *  КОНТЕКСТ И ПРАВИЛА
   * ============================================================ */
  /* Разделы сайта, у которых СВОЯ обложка в шапке: туда СВОЙ баннер
   * пользователя не ставим — гильдии всегда несут свой баннер/логотип.
   * На этих страницах тема работает только для обоев и аватарки.
   * Появятся другие такие разделы (ивенты, кланы...) — добавить regex в список. */
  const BANNER_OWNER_PATHS = [
    /^\/guilds(\/|$)/,
  ];

  function getContext() {
    const path = location.pathname;
    const m = path.match(/^\/users\/@?([^/?#]+)/);
    if (m) {
      const handle = decodeURIComponent(m[1]);
      if (state.selfHandle && handle === state.selfHandle) return { kind: 'self', handle };
      return { kind: 'user', handle };
    }
    if (BANNER_OWNER_PATHS.some(re => re.test(path))) return { kind: 'page', ownsBanner: true };
    return { kind: 'page' };
  }

  function resolveParts(spec, theme) {
    if (!theme) return [];
    if (spec == null) spec = 'all';
    const list = typeof spec === 'string'
      ? (PRESETS[spec] ?? [spec])
      : Array.isArray(spec) ? spec : [];
    return list.filter(p => theme[p]);
  }

  /* ============================================================
   *  АВТОТЕМА ПО СОДЕРЖИМОМУ ПРОФИЛЯ (setuserstheme)
   *  Если на странице профиля найден selector:
   *    - у владельца НЕТ своего баннера → тема cfg.integrate
   *      (наш баннер интегрируется в страницу);
   *    - свой баннер ЕСТЬ → тема cfg.nointegrate (не интегрируется).
   *  Работает только на чужих профилях БЕЗ правила .rule/.ruleset
   *  (явные правила всегда имеют приоритет).
   * ============================================================ */
  function profileHasOwnBanner() {
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;   // наша вставка — не «свой»
      return true;    // любой родной баннер сайта, даже спрятанный нами ранее
    }
    return false;
  }

  function resolveAutoTheme() {
    if (!state.autoThemes.size) return null;
    for (const [selector, cfg] of state.autoThemes) {
      if (!document.querySelector(selector)) continue;         // маркера нет — мимо
      const name  = profileHasOwnBanner() ? cfg.nointegrate : cfg.integrate;
      const theme = name ? state.themes[name] : null;
      return theme ? { theme, parts: cfg.parts } : null;
    }
    return null;
  }

    function applyCurrent() {
    const t0 = performance.now();
    stats.applies++;
    stats.lastApplyAt = Date.now();

    // 0) Пересобрать CSS правил — тогда «чужие» темы работают везде
    syncRuleStyles();
    syncCardStyles();

    const ctx = getContext();
    const selfRule  = state.rules.get(state.selfHandle);
    const selfTheme = selfRule && state.themes[selfRule.theme];

    // 1) Своя мини-аватарка в навбаре — везде
    if (selfTheme) {
      if (selfTheme.avatar)      setVar('avatar', selfTheme.avatar);
      if (selfTheme.avatarFrame) setVar('avatar-frame', selfTheme.avatarFrame);
    }

    // 2) Тема для текущей страницы
    let pageTheme = null;
    let pageParts = [];

    if (ctx.kind === 'page') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? state.globalParts.filter(p => selfTheme[p]) : [];
      // ОБОИ — только в своём профиле. Иначе слой #fw-wallpaper-video
      // (fixed, inset:0) перекрывал обои на главной, в чатах и везде.
      pageParts = pageParts.filter(p => p !== 'wallpaper');
      // Гильдии и другие разделы со своей обложкой: часть 'banner' выпадает,
      // чтобы наш баннер не подменял их собственный. applyBanner(null) при
      // этом заодно чистит маркеры старой версии, если она успела
      // подменить баннер гильдии до обновления.
      if (ctx.ownsBanner) pageParts = pageParts.filter(p => p !== 'banner');
    } else if (ctx.kind === 'self') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? resolveParts(selfRule.parts, selfTheme) : [];
    } else {
      const rule = state.rules.get(ctx.handle);
      pageTheme = rule && state.themes[rule.theme];
      if (pageTheme) {
        pageParts = resolveParts(rule.parts, pageTheme);
        // чужие профили: обои темы НЕ применяем (только аватар/рамка/баннер)
        pageParts = pageParts.filter(p => p !== 'wallpaper');
      } else {
        // setuserstheme: автотема по содержимому профиля (нижний приоритет)
        const auto = resolveAutoTheme();
        if (auto) {
          pageTheme = auto.theme;
          pageParts = resolveParts(auto.parts, pageTheme).filter(p => p !== 'wallpaper');
        }
      }
    }

    // 3) Решаем, идём ли через «интегрированный баннер» (только для чужих профилей)
    const useIntegrated = ctx.kind === 'user'
      && pageTheme?.integrateBanner === true
      && pageTheme.banner
      && isImage(pageTheme.banner);

    // 4) Интегрированный баннер — СНАЧАЛА вставка/удаление. Если убрать его
    //    после applyBanner, его <img> успевает перехватить выбор базы и
    //    видеобаннер вставляется внутрь integrated-блока, а затем удаляется
    //    вместе с ним (см. applyBanner).
    applyIntegratedBanner(useIntegrated ? pageTheme : null, ctx);

    // 5) Баннер и обои
    //    Если интегрированный — обычный механизм (--banner / видео-свап) не трогаем
    applyBanner(useIntegrated
      ? null
      : (pageParts.includes('banner') && pageTheme?.banner ? pageTheme.banner : null));

    // ОБОИ темы: только в своём профиле (см. фильтр pageParts выше)
    const themeWallpaper = (pageParts.includes('wallpaper') && pageTheme?.wallpaper)
      ? pageTheme.wallpaper : null;
    applyWallpaper(themeWallpaper);

    // 6) Маркеры профиля
    if (ctx.kind === 'self' || ctx.kind === 'user') {
      markProfile(pageTheme, pageParts);
    } else {
      unmarkProfile();
    }
    // 7) Эмодзи-статус рядом с именем (только self)
    applyEmojiStatus(ctx.kind === 'self' ? selfTheme : null, ctx);

    // 8) Фоны страниц (pageBackground) — строго ПОСЛЕ applyWallpaper: иначе
    //    на не-профильных страницах clearWallpaper() от applyWallpaper(null)
    //    гасил '@self'-видео-слой, только что включённый фоном страницы.
    const bgVideo = applyPageBackgrounds();

    // Слой обоев: фон страницы важнее темы, но решение — одно на прогон
    setWallpaperLayer(bgVideo || (isVideo(themeWallpaper) ? themeWallpaper : null));

    stats.lastApplyMs = Math.round(performance.now() - t0);
    if (state.debug) {
      console.log('[fw] apply', ctx.kind + (ctx.handle ? ':' + ctx.handle : ''),
        '| banner:', (ctx.kind === 'page' && ctx.ownsBanner) ? 'guild — свой'
                  : (pageParts.includes('banner') && pageTheme?.banner ? 'тема' : '—'),
        '| wallpaper:', pageParts.includes('wallpaper') && pageTheme?.wallpaper ? 'тема' : '—',
        '| pageBg:', state.pageBackgrounds.size ? 'on' : 'off',
        '| ' + stats.lastApplyMs + 'ms');
    }
  }

  /* ============================================================
   *  РЕАКТИВНОСТЬ
   * ============================================================ */
  let lastUrl = location.href;
  let rafId = 0;

  function scheduleApply() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; applyCurrent(); });
  }

  function onMaybeNavigate() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      scheduleApply();
    }
  }

  // Navigation API — pushState / back / forward в современных SPA
  if (globalThis.navigation?.addEventListener) {
    navigation.addEventListener('navigatesuccess', () => {
      lastUrl = location.href;
      scheduleApply();
    });
  }
  window.addEventListener('popstate', onMaybeNavigate);

  // DOM-мутации — перерисовки SPA + смена URL вместе с ними
  const obs = new MutationObserver(() => {
    stats.observed++;
    onMaybeNavigate();
    scheduleApply();
  });
  const startObs = () => obs.observe(document.body, { childList: true, subtree: true });
  if (document.body) startObs();
  else document.addEventListener('DOMContentLoaded', startObs, { once: true });

  // Страховка: раз в секунду проверяем URL (для навигаций без DOM-мутаций)
  setInterval(onMaybeNavigate, 1000);

  scheduleApply();

  /* ============================================================
   *  ПУБЛИЧНОЕ API
   * ============================================================ */
  return {
    /* темы */
    addTheme(name, data) { state.themes[name] = data; invalidateRuleStyles(); scheduleApply(); return this; },
    registerThemes(map)  {
			Object.assign(state.themes, map);
			invalidateRuleStyles();
			scheduleApply();
			return this;
		},
    removeTheme(name)    { delete state.themes[name]; invalidateRuleStyles(); scheduleApply(); return this; },

    /* кто я */
    setSelf(handle) { state.selfHandle = handle; invalidateRuleStyles(); scheduleApply(); return this; },

    /* своя тема */
    selfTheme(name, parts = 'all') {
      if (!state.selfHandle) { console.warn('[fw] setSelf first'); return this; }
      state.rules.set(state.selfHandle, { theme: name, parts });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* правила для других
     * rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null)
     *  extraHrefs — дополнительные href (напр. /conversations/~ID), где узнавать пользователя
     *  alt        — display name для мест, где ссылка ведёт не на профиль (превью в друзьях)
     */
    rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null) {
      if (themeName == null) state.rules.delete(handle);
      else state.rules.set(handle, { theme: themeName, parts, extraHrefs, alt });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },
    removeRule(handle) { state.rules.delete(handle); invalidateRuleStyles(); scheduleApply(); return this; },

    /* ── ПАКЕТ ПРАВИЛ: одна тема на несколько пользователей ──
     * Было:  .rule('shiruho','adept','all',[],'Zarnoe')
     *        .rule('negezor','adept','all',[],'Negezor') …
     * Стало: .ruleset('adept','all',{ shiruho:'Zarnoe', negezor:'Negezor', … })
     *   map: handle → alt (display name для img[alt="…"]) | null |
     *        { alt, extraHrefs }
     *   .ruleset(null, parts, {…}) — удалить правила перечисленных handle
     */
    ruleset(themeName, parts = 'all', map = {}) {
      for (const [handle, v] of Object.entries(map || {})) {
        if (themeName == null) { state.rules.delete(handle); continue; }
        const alt   = (v && typeof v === 'object') ? (v.alt ?? null) : (v ?? null);
        const extra = (v && typeof v === 'object') ? (v.extraHrefs ?? []) : [];
        state.rules.set(handle, { theme: themeName, parts, extraHrefs: extra, alt });
      }
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* ── АВТОТЕМА ПО ПРОФИЛЮ ──
     * setuserstheme({ integrate: 'podsos', noinegrate: 'podsos_no_banner' },
     *               'all', '.client-header__ver')
     * На чужом профиле, у которого НЕТ темы через .rule/.ruleset:
     *   - селектор найден и своего баннера нет → тема integrate
     *     (наш баннер интегрируется в страницу);
     *   - селектор найден и свой баннер есть → тема noinegrate
     *     (не интегрируется, баннер подменяется обычным механизмом).
     * Ключи: integrate — обязателен, noinegrate (или nointegrate) — нет.
     * Сброс: .setuserstheme(null, null, '.client-header__ver')
     */
    setuserstheme(themes, parts = 'all', selector = null) {
      if (!selector) { console.warn('[fw] setuserstheme: нужен selector'); return this; }
      if (!themes) { state.autoThemes.delete(selector); scheduleApply(); return this; }
      state.autoThemes.set(selector, {
        integrate:   themes.integrate   ?? null,
        nointegrate: themes.noinegrate ?? themes.nointegrate ?? null,
        parts,
      });
      scheduleApply();
      return this;
    },
    
    /* ── фоны отдельных страниц ──
		 * pageBackground(selector, repurl, url)
		 *  selector — CSS-селектор элемента (например '.wrapper')
		 *  repurl   — где применять: '*' | '@pages' | '/conversations' | [ '/a', '/b' ]
		 *  url      — ссылка на картинку, либо '@self' — обои своей темы
		 *  Чтобы убрать: pageBackground('.wrapper')  без url
		 */
		pageBackground(selector, repurl, url) {
		    if (!url) state.pageBackgrounds.delete(selector);
		    else state.pageBackgrounds.set(selector, { repurl, url });
		    applyPageBackgrounds();
		    return this;
		},
    
    /* ── подмена карточек ──
     * replacecards({ 'slug': { name?, img? }, ... })
     *  - мерж: добавляет/обновляет указанные slug'и, остальные не трогает
     *  - если передать null — очистить всё
     *  - у slug можно сбросить одной карточки через replacecards({ 'slug': null })
     */
    replacecards(map) {
      if (!map || typeof map !== 'object') {
        state.cardReplaces.clear();
      } else {
        for (const [slug, data] of Object.entries(map)) {
          if (data == null) state.cardReplaces.delete(slug);
          else state.cardReplaces.set(slug, { ...data });
        }
      }
      cardStylesDirty = true;
      syncCardStyles();
      return this;
    },
    removeCard(slug) { state.cardReplaces.delete(slug); cardStylesDirty = true; syncCardStyles(); return this; },
    clearCards()     { state.cardReplaces.clear(); cardStylesDirty = true; syncCardStyles(); return this; },

    /* что применять на не-профильных страницах */
    globalParts(parts) { state.globalParts = parts; scheduleApply(); return this; },

    /* селекторы */
    selectors(sel) { Object.assign(state.selectors, sel); scheduleApply(); return this; },

    /* диагностика мерцания/циклов: смотри applies vs observed и lastApplyMs */
    diag() {
      return {
        ...stats,
        url: location.href,
        rules: state.rules.size,
        themes: Object.keys(state.themes).length,
        pageBackgrounds: [...state.pageBackgrounds.entries()],
        cssVars: [...cssVars.keys()],
        wpLayerUrl: wpLayer.url,
      };
    },
    /* подробный лог каждого прогона в консоль */
    debug(on = true) { state.debug = !!on; scheduleApply(); return this; },

    /* ручное применение */
    apply: applyCurrent,

    /* полный сброс всего, что мы навесили */
    reset() {
      delVar('avatar'); delVar('avatar-frame');
      clearBanner(); clearWallpaper(); unmarkProfile();
      state.pageBackgrounds.clear();

      document.querySelectorAll('[data-fw-integrated-banner]').forEach(el => el.remove());
      document.documentElement.removeAttribute('data-fw-integrated-banner-active');

      document.querySelectorAll('[data-fw-emoji]').forEach(el => el.remove());   // ← новая

      state.rules.clear();          clearRuleStyles();
      state.autoThemes.clear();
      state.cardReplaces.clear();   clearCardStyles();
    },

    /* диагностика */
    getContext,
    inspect: () => ({
      selfHandle: state.selfHandle,
      themeNames: Object.keys(state.themes),
      rules: [...state.rules.entries()].map(([h, r]) => ({ handle: h, ...r })),
      globalParts: state.globalParts,
      autoThemes: [...state.autoThemes.entries()].map(([sel, c]) => ({ selector: sel, ...c })),
      context: getContext(),
      markers: {
        profile:  document.querySelectorAll('[data-fw-profile]').length,
        avatar:   document.querySelectorAll('[data-fw-avatar]').length,
        avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
        frame:    document.querySelectorAll('[data-fw-frame]').length,
        banner:   document.querySelectorAll('[data-fw-banner]').length,
        pageBg:   document.querySelectorAll('[data-fw-page-bg]').length,
      },
      ruleStyles: (document.getElementById('fw-rule-styles')?.textContent || '').slice(0, 400),
      vars: {
        avatar:     getComputedStyle(document.documentElement).getPropertyValue('--avatar').slice(0, 40),
        avatarFrame:getComputedStyle(document.documentElement).getPropertyValue('--avatar-frame').slice(0, 40),
        banner:     getComputedStyle(document.documentElement).getPropertyValue('--banner').slice(0, 40),
        wallpaper:  getComputedStyle(document.documentElement).getPropertyValue('--wallpaper').slice(0, 40),
        userAvatar: getComputedStyle(document.documentElement).getPropertyValue('--user-avatar').slice(0, 40),
        userFrame:  getComputedStyle(document.documentElement).getPropertyValue('--user-frame').slice(0, 40),
      },
    }),
    diagnose() {
      const found = findProfileAvatar();
      return {
        ctx: getContext(),
        found: {
          link:      !!found,
          frame:     !!found?.frame,
          imgAvatar: !!found?.imgAvatar,
          wrapper:   !!found?.wrapper,
        },
        markers: {
          profile:  document.querySelectorAll('[data-fw-profile]').length,
          avatar:   document.querySelectorAll('[data-fw-avatar]').length,
          avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
          frame:    document.querySelectorAll('[data-fw-frame]').length,
        },
        ruleStyles: document.getElementById('fw-rule-styles')?.textContent || '',
      };
    },
  };
})();

/* Экспорт Fw в страницу: без этого Fw.diag()/Fw.reset()/Fw.debug() недоступны
 * из консоли DevTools — в песочнице Tampermonkey top-level const странице
 * не виден. unsafeWindow — реальное окно страницы; при @grant none или прямой
 * вставке скрипта это просто window. При дубле-запуске не перезаписываем
 * экспорт работающего экземпляра. */
try {
  if (!Fw.__duplicate) {
    const __target = (typeof unsafeWindow !== 'undefined') ? unsafeWindow
                   : (typeof window !== 'undefined' ? window : globalThis);
    __target.Fw = Fw;
  }
} catch (e) { /* не экспортировалось — сниппет диагностики сообщит об этом */ }

/* ============================================================
 *  THEMES
 * ============================================================ */
const THEMES_DATA = {
  main: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/379/4b14b05c6a5bbd2dedac114a527001ffef2fd9ad.webp',
    banner:      'https://mirai.senkuro.net/collectibles/41/58dfe0c91fd90edf2ae193cd84de1b7f69950273_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/56/023237e6c293d942cec4a8de2261f809bbd686a9_1920.webm',
    integrateBanner: false,
  },
  shrek: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/399/8af1120d3999d3208acd60c8c35cff2cbbab1a93.webp',
    banner:      'https://mirai.senkuro.net/collectibles/354/e5daf506564fe845d7cb1d6902e0891357ba4c35.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/279/420d51c41e20b869ee0fb7eb13cc082fbc4c13c1_1920.webm',
    integrateBanner: false,
  },
  cute_violet: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/411/5b3eeb6cac4de2e462c27c9042dc4fc33a250d11.webp',
    banner:      'https://mirai.senkuro.net/collectibles/353/e75d9d6492dda57839e7f1e81c15f3cdf0ba476c.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/290/29d778ff773cd9d6072144a8f9500f63133cf545_1920.webm',
    integrateBanner: false,
  },
  spiderman: {
    avatar:      'https://mirai.senkuro.net/collectibles/327/f8508b64f54835a7abdbd4730e466a3d59898f1e.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/440/1de53f9985b1308b55aef1a6f01cdb567fc839f4.webp',
    banner:      'https://mirai.senkuro.net/collectibles/299/256a4b7a95e2601d55021fbb9817801620d33af2_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/280/c363fa90dd0cb6eed7806124b3ab4bc3d46a6c6c_1920.webm',
    integrateBanner: false,
  },
  red: {
    avatar:      'https://i.pinimg.com/736x/25/ba/67/25ba678ba36a74bdc0d99b1ab81717df.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=e19bb859e4c75ea3ab2f2d64b0273534_l-8196710-images-thumbs&n=13',
    wallpaper:   'https://i.pinimg.com/originals/8d/b5/81/8db5811d5e570b00441fbe14484538ad.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  jane_doe: {
    avatar:      'https://mirai.senkuro.net/collectibles/185/feeb08d3018478556b351e0703e5a4d60dabe34b.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	jane_doe_full: {
    avatar:      'https://mirai.senkuro.net/collectibles/218/4841a26bb670062381e2f32c8db6f42f9b49ad20.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hot_vampire: {
    avatar:      'https://i.pinimg.com/236x/1c/0a/96/1c0a962a38fe640f2bf8b9100808dd79.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://sun9-45.vkuserphoto.ru/s/v1/ig2/YwpuljJQjxSlNrWl6IfZUVDdVOkPtAFnuzFxUcZA6kDsSzpcjqyPIBp-B-J3whYh3Yh2obpIsN8Zody5LtEpgNjB.jpg?as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x304,640x360,720x405,1080x607,1280x720,1440x810,2560x1440&cs=2560x0&from=bu&quality=95',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  violet_hacker: {
    avatar:      'https://cdn.fastcup.net/logos/teams/182994_89fn07do0.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/238/6c53efbf1c258418a1a131cf37dce1ade65fed20.webp',
    banner:      'https://yandex-images.clstorage.net/JT50K1Z86/3e67452znL/xRrlrbPnwPdb6SBpo8ZkrBktV7BZ7H1gkSd59JK0SmNeBIgHr_4p_C1721_NoydCiJ4y0z7Ia1PhMteAdtkin4VMpv_zuYf3Xv1rY-_caLwMYUrzQ_4lbKccBdC2imMEJCb4fOD5cfstN8cY3sQeBrCxSrcP8Q404xKzlFW7XMzBLcW4tNeJzkb2QXS70mqPOUddhXS6dRmrGh3VgZRnOwUDy2Lf9n36DBuoDePTF3a4snOtDf45Luk6jJZ1vHzo0RHJo5HClPhpz01Cj8p5rxFIcqBqkHIZuic287GlRjAmMeBj8N9v-SkjoBLi9yJ8p6t5lzTSEQzgAqCbY5tk-vsN-aSjwqjjUu5lQLv7WqUwbmG9e5pOHqAHHfujrGsMAgbBXtTvUekFC70P5_MWaoyObpI-zhUv_BK3vFaCZe3lCumvqN-7yVP8b0SM7mmeG0hcgUOFUjyAAS3iuJZOGQggyGP17GX0Gw24HMTOLFWfjGixEsY0LsIrl7RUmX3a2DbVoLDYh-tX8ntAj8xlijhEfpt9lVomkAstxqe6eDkVMcle__t9yQk2pyTAyTZlja9FqzLFMBflFoiQQqVl8uAX2qCo9Z7KRdF3fqDbVL8sdHCcR5pANI0iCPytoEUOOSn-R-n6bd4dJJk52fgKX5K4VoEIzxQC6z6xi0KiWP7SOd-ZmNO721rDYH6Xx0mTCWhUk1qBfCizMjTroL5WER4k3GTp-VLaJiKkEuHsLV6ugnOCBOcAKdUgr7RJulL53TfbtbbxpspJ93lYkt5VrTFSUbZjtHsmry8n3Z2lTzMOKOVl7vpH2iY6oDvk1wxnhLNKqSzqKDjoAYScQJ5O0Ng524O09ojwfMhBdaTQZIY5dFeNb5N8Bqs6NMGRjWI7DiT2ZffobvU5P7Er7dkXU6u5ZpIZ_TgP4BSPvXGtWf_5C9uJt8W92Gj-S0Gr7HCvKlBQgmiMXRKJIgHXhr8',
    wallpaper:   'https://sun9-72.vkuserphoto.ru/s/v1/ig2/YudmsCE7o96dpDoigkDQdRPM50cOSJD8lr74r23C_ySlDD8aaxErH7QR56dLLUxZRrpOLPQEpYKlVWhg0Znh3bUQ.jpg?quality=95&as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x303,640x360,720x405,1080x607,1280x719,1440x809,1600x899&from=bu&u=tRa_Lf5eH2FnxG_6Ae2WePI8-YpLHF7hhFvsIdszVuE&cs=1600x0',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://i.pinimg.com/474x/4f/00/f9/4f00f9b2fc9a95033b63c58c8c601ee9.jpg',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you2: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=3bf7f10099aa804db24712799729a15f_l-5888104-images-thumbs&n=13',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	violet_zlo: {
    avatar:      'https://mirai.senkuro.net/collectibles/427/af1b29d1876d810f8f8f5312c65eadafeb4928d3.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://mirai.senkuro.net/collectibles/353/e75d9d6492dda57839e7f1e81c15f3cdf0ba476c.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/290/29d778ff773cd9d6072144a8f9500f63133cf545_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hellowin: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/438/4614c138ffdf3c52ac3e179437c466cd2f640b9a.webp',
    banner:      'https://mirai.senkuro.net/collectibles/444/683c6f037bbe64ae0a6eafb150584161970b7c19.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/53/8bddbafc1c5bfdfbb77eb478df6a08651800b34e_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  neon: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/247/c641a61d87dd84cdeeced56708c0fd12d13eb034.webp',
    banner:      'https://mirai.senkuro.net/collectibles/67/0d65707807cc90c3cc3ef093dcf56df4c88c7068_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/2/4e25fec55be964d04633e724db6bb317cefc2c1b_1920.webm',
    integrateBanner: false,
  },
  white: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/96/05c78024f1d1d28d9f57160baaadcd0deb90b08b.webp',
    banner:      'https://mirai.senkuro.net/collectibles/351/c8bca7aaa99b514bbc86423708a9d9c6113b5d24.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/64/79e730b65d617b74722ce0d52189523eebb2fc72_1920.webm',
    integrateBanner: false,
  },
  late: {
    avatar:      'https://mirai.senkuro.net/collectibles/106/3069871afd450aaf002ab641d3012d9a0b962b9f.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/52/2c3de258e816f9b97afe217c5d2cfd15ad9135ea_1920.webm',
    integrateBanner: true,
  },
	adept: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: true,
  },
	adept_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: false,
  },
	podsos: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: true,
  },
	podsos_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: false,
  },
};

/*
Забаненные:
brutal_dick (предположительно стал: yakuza)
*/

/* ============================================================
 *  BOOTSTRAP 
 * ============================================================ */
Fw
  .registerThemes(THEMES_DATA)
  .setSelf('192400650171074054')
  .selfTheme('violet_zlo', 'all')
  .globalParts(['avatar', 'avatarFrame', 'banner', 'wallpaper'])
	.rule('late', 'late', 'all', [], 'LATE')
	.ruleset('adept', 'all', {
    shiruho: 'Zarnoe',
    negezor: 'Negezor',
    phantom: 'Phantom',
	})
	.ruleset('adept_no_banner', 'all', {
    deeaz: '𝗗𝗲𝗲𝗮𝗭',
    senkurosama: 'Senkuro Sama',
	})
  .replacecards({
    'baiafw-hayes-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/4db778cc4de6de8ccd86cce7fb782f23bdf08e3c.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'trk-nine-tailed-fox-c': {
    	name: 'Агнес Тахеон',
      img:  'https://mirai.senkuro.net/cards/characters/55436693130678819/99e669d6cb7420789839b5efec0bbd7a48cb1b1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-wangnan-ja-b': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/21a6762475072975524e9cc7956f7e8933e22133.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'te-j-raosa-d': {
    	name: 'Хан Суён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/043d2e5c02830b8573e8db5fb2fd50274ebf8d4f.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'am-rezef-hill-b': {
    	name: 'Риас Гремори',
      img:  'https://mirai.senkuro.net/cards/characters/55436689297084963/89adb699cd831745738174d255800746a4f28f18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tp-ja-hyun-a': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/3d06fe45bb4ff87c4ad06a142e263dea6a9502ab.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-raora-panthera-c': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/e27a44c8d60ed7d85e565bd4a15f389445e05cbc.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-shio-howl-d': {
    	name: 'Эллис фон Атараксия',
      img:  'https://mirai.senkuro.net/cards/characters/46793276925169814/7801fce80ce86bb8b13c37cbba8ab4e05f9d14ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dfd-chris-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/db040c50deb8c01c144a94f1075a5455aac6c2b4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'bumgd-shickler-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/8e83ee5a15c0af82920489b58ad24bd880beafb2.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tl-jeongyu-yoo-d': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/279e34b6c64dc406b8a3d30a670bd2e6b2f75eb6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'jbh-rudiger-winterwald-d': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/67795aa50e4b119e272a2580a8547a65dc49efc0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'hnr-sheska-f': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/5acb707c3c6a892f407722a77c679c7d970fe116.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'eisnw-raffael-de-baldassar-c': {
    	name: 'Мусаши',
      img:  'https://mirai.senkuro.net/cards/characters/59342567149461309/7811bf80a36728a503159b69ff066c4594985300.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmtba-enzy-d': {
    	name: 'Мио Хаймия',
      img:  'https://mirai.senkuro.net/cards/characters/209339415225452039/17d35f23cb8db509a50b0237f491b7962379898e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-yorktown-d': {
    	name: 'Тэль',
      img:  'https://mirai.senkuro.net/cards/characters/82559199631961622/545e3f347baae35530601576418d4d72e264e172.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gmt-cheongsu-d': {
    	name: 'Син Хэ Ин',
      img:  'https://mirai.senkuro.net/cards/characters/169041903982038238/f8f0ab983e6d274885f2b8baac9e475475a3ad92.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'nng-jihyuk-yoo-d': {
    	name: 'Химико Тога',
      img:  'https://mirai.senkuro.net/cards/characters/52663565831697143/7fc01dc14c765049f5d25827646ef8e9cca848c5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'uebej-layla-llewellyn-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/bb4773aad7c05417ee841f1e2da2b02779090275.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sg-hansol-pi-f': {
    	name: 'Хомура Акэми',
      img:  'https://mirai.senkuro.net/cards/characters/46789289417134230/bf423530740ae07772f60a567ebeef3f1afd9fda.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbctma-ellen-artorius-d': {
    	name: 'Сильфиетта',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542137891/a801904f78abd87665deec664e8c59504cf4ee7d.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-air-shakur-d': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/be0d54bc052e13714d445f436e29ab208e7eed18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tdral-diavel-f': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/d178177a7c3d0b61ee7b164d2b9c488d178a46c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tlisbam-claude-dian-bister-f': {
    	name: 'Ютия Блудиа',
      img:  'https://mirai.senkuro.net/cards/characters/211368776854160903/236e82a7e3cecf7e17b321bfbf659353908ba4f7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbnw-ha-ru-f': {
    	name: 'О Кан У',
      img:  'https://mirai.senkuro.net/cards/characters/72620113135726102/5698d6ebab3eb0b267946e1afbf570b197e2e7a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ygstm-nadrika-f': {
    	name: 'Таня Дегуршафф',
      img:  'https://mirai.senkuro.net/cards/characters/55436691348820515/433807ddef1c4d543cf98ce1a0ddfef6295457b7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'l-yeonwoo-kim-d': {
    	name: 'Киётака Аянокоджи',
      img:  'https://mirai.senkuro.net/cards/characters/53314972817591898/b02ac84e5526db661ef96d8e62a441988e35fcd5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-maruzensky-f': {
    	name: 'Крул Цепеш',
      img:  'https://mirai.senkuro.net/cards/characters/46790528330649750/d6e94d4358912093d1168b5d5f041e751a2f5460.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-nekomata-okayu-9tif-f': {
    	name: 'Резе',
      img:  'https://mirai.senkuro.net/cards/characters/46792334632833174/30aec93579edd00206f075678bd584251df9ff73.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gi-barbara-d': {
    	name: 'Хитори Гото',
      img:  'https://mirai.senkuro.net/cards/characters/55436693270598179/a5ba98c8c139948d53c47c8b35289cbd150beac7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-bismarck-d': {
    	name: 'Юмэко Джабами',
      img:  'https://mirai.senkuro.net/cards/characters/46790780425097366/10fa1d252f14418a1c18545001abb9e72828a255.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'vs-tae-ho-lee-c': {
    	name: 'Роберт Эдвард О. Спидвагон',
      img:  'https://mirai.senkuro.net/cards/characters/52660752946885367/7a3cceed55f80606da57cb1f4d9e1067642858c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dg-sitri-f': {
    	name: 'Лэйн Ивакура',
      img:  'https://mirai.senkuro.net/cards/characters/55436687587775011/e779606ba9724df29337e75906d75d4402d6f399.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tb-sae-hie-f': {
    	name: 'Пэк Сахон',
      img:  'https://mirai.senkuro.net/cards/characters/241229685910947382/81f6519077b309d72ba69fb5231218d1711cf7e0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tgd-ira-choi-f': {
    	name: 'Ким Едам',
      img:  'https://mirai.senkuro.net/cards/characters/252391249468868097/ce567a3495343a76f230473b4831afdad9fd7d65.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-gawr-gura-f': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/fa650edb69f206318d0197dba44abcfb54dd4f13.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'mis-mino-han-f': {
    	name: 'Хан Су Ён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/b071f4ba4b31d11ec8e0f00e9fb43d37011f4e1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ikaap-park-sihoo-f': {
    	name: 'Юрнет Сид',
      img:  'https://mirai.senkuro.net/cards/characters/82559198474333718/489ee7a1cca64b68b709180b45b7e91c7be2c633.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ar-yon-ran-seo-f': {
    	name: 'Ая Сямэймару',
      img:  'https://mirai.senkuro.net/cards/characters/54589345616632632/19693eeeeb497e3ee66d2347e6e1248890c1a387.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sr-mihui-yang-f': {
    	name: 'Шикибу Мурасаки',
      img:  'https://mirai.senkuro.net/cards/characters/102883845497424482/72b6d146727d1502b648af89d640bc6ae3b52e09.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-vincente-f': {
    	name: 'Вира',
      img:  'https://mirai.senkuro.net/cards/characters/247576421898717794/496200dc40ca9750fa1897f1ff6769e99c7a1b00.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    
    // Осколки:
    'sna-terryl-rihan-c': {
    	name: 'Сваллоу',
      img:  'https://mirai.senkuro.net/cards/characters/200207253410694713/d809acf2a8f9e3971e11758500f2f73d37f55c99.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-licia-shelman-d': {
    	name: 'Маганэ Чикуджоин',
      img:  'https://mirai.senkuro.net/cards/characters/55436691738366499/4bb71ebe101807830a3a8164ee4015c11676a436.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'lotnb-ha-seol-eun-a': {
    	name: 'Шираками Фубуки',
      img:  'https://mirai.senkuro.net/cards/characters/55436692835766819/d188a9bdfa4fea3447fb3242f98ac005545ec1d6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'egh-fjord-barrat-d': {
    	name: 'Макима',
      img:  'https://mirai.senkuro.net/cards/characters/46792326596546710/81c62ad7b695cff885b041b1e65bd6bde92cfb98.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'fc3-ba-ram-gi-c': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/567d159cdd7057848b530815b8a95b9bb8035a88.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'smn-t-bone-d': {
    	name: 'Рёмен Сукуна',
      img:  'https://mirai.senkuro.net/cards/characters/46792054151336086/b00e50c2c4113566563d383444d6f95a4a7779b3.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'wb-min-woo-yoon-d': {
    	name: 'Зеро Ту',
      img:  'https://mirai.senkuro.net/cards/characters/46791893375275158/c1b74963b1d6904147f1d297b464b8354c98a9ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-taihou-d': {
    	name: 'Велкист',
      img:  'https://mirai.senkuro.net/cards/characters/238765471577425455/8e23efbe190eb9fb881f9b41847348cbaab840dd.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ych-joshua-sanders-d': {
    	name: 'Легин',
      img:  'https://mirai.senkuro.net/cards/characters/254130708455507510/6df0d047b8afb17bff16a4905baa0b541decd8a6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tfvotda-asen-adel-b': {
    	name: 'Аквамарин Хосино',
      img:  'https://mirai.senkuro.net/cards/characters/55436692864537123/8c55ba7afa449a94c839a79976f41dc701dbb4a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'irywitlym-elisa-di-lapelsia-d': {
    	name: 'Алукард',
      img:  'https://mirai.senkuro.net/cards/characters/52660272984290039/b521a02451686e66906243b23d078e453793bfb4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmhjbg-chungwoo-ryu-d': {
    	name: 'Рокси Мигурдия',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542268963/5c78bfa94c4d49eff85c5db7483382bca56dbbdf.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
  });
})();

(() => {
/* ============================================================
 *  FRAMEWORK
 * ============================================================ */
const Fw = (() => {
  /* ── Защита от двойного запуска ─────────────────────────────
   * Если включены ДВЕ версии скрипта (старая + новая одновременно),
   * они воюют за один DOM: одна ставит маркеры/баннер, вторая их
   * сносит (el.remove(), безусловный unmarkProfile) — и оба
   * экземпляра кормят свои MutationObserver → applyCurrent
   * крутится 60 раз/сек и грузит процессор. DOM-маркер ставится
   * СИНХРОННО, поэтому второй экземпляр (даже в другом изолированном
   * мире юзерскриптов) видит его и не стартует.
   * В Tampermonkey должна быть включена только ОДНА версия. */
  if (document.getElementById('fw-instance-guard')) {
    console.warn('[fw] Уже работает другой экземпляр этого скрипта — этот запуск отключён. '
      + 'Оставь в Tampermonkey только одну версию (старые отключи/удали).');
    return { __duplicate: true };
  }
  try {
    const guard = document.createElement('div');
    guard.id = 'fw-instance-guard';
    guard.style.display = 'none';
    (document.head || document.documentElement).appendChild(guard);
  } catch (e) { /* documentElement существует всегда */ }

  /* Статичные правила, без которых механизм баннера ломается: Vue при
   * перерисовке может затереть наш inline display:none у спрятанного
   * баннера (сброс style-атрибута) — дублируем скрытие CSS-правилом
   * по data-атрибуту. */
  function ensureCoreStyles() {
    let el = document.getElementById('fw-core-styles');
    if (el) return;
    el = document.createElement('style');
    el.id = 'fw-core-styles';
    el.textContent = '[data-fw-banner-hidden] { display: none !important; }';
    /* Если скрипт стартует раньше, чем появился <html> (например
     * @run-at document-start), documentElement ещё null — и appendChild
     * падал, обрывая весь фреймворк. В этом случае ждём DOMContentLoaded. */
    const host = document.head || document.documentElement;
    if (!host) {
      document.addEventListener('DOMContentLoaded', ensureCoreStyles, { once: true });
      return;
    }
    host.appendChild(el);
  }
  ensureCoreStyles();

  const PARTS = ['avatar', 'avatarFrame', 'banner', 'wallpaper'];
  const PRESETS = {
    all:      PARTS.slice(),
    profile:  PARTS.slice(),
    cosmetic: ['avatar', 'avatarFrame'],
    none:     [],
  };

  /* Селекторы внутри <a>, по которым сажаем аватар/фрейм — покрывают и профиль, и списки */
  const AVATAR_SELECTORS = ['.avatar-pic img', '.avatar-wrapper__img img'];
  const FRAME_SELECTORS  = ['.avatar-frame img'];

  const state = {
    selfHandle: null,
    themes:     {},
    rules:      new Map(),                       // handle -> { theme, parts, extraHrefs?, alt? }
    cardReplaces: new Map(),                     // slug   -> { name?, img? }
    pageBackgrounds: new Map(),        // key = selector, value = { repurl, url }
    autoThemes: new Map(),                       // selector -> { integrate, nointegrate, parts }  (setuserstheme)
    globalParts: PARTS.slice(),                  // что применять на не-профильных
    debug: false,                                // подробный лог: Fw.debug(true)
    selectors: {
      profileAvatarLink: '.client-panel__avatar',   // <a> с аватаром в шапке профиля
      banner: '.banner-wrapper .client-bg__cover, .client-top .client-bg__cover, img[alt$="\'s banner"]',
      wallpaper:         'video.wallpaper-wrapper-media',
    },
  };

  /* ---------- утилиты ---------- */
  const isVideo = (u) => /\.(webm|mp4|mov|m4v|ogv)(\?.*)?$/i.test(u);
  const isImage = (u) => {
    if (!u || isVideo(u)) return false;
    return /\.(jpe?g|png|webp|gif|avif|bmp|svg)(\?.*)?$/i.test(u)
        || !/\.\w{2,5}(\?.*)?$/i.test(u);
  };
    /* ---------- сопоставление URL с текущим путём ----------
   *  repurl: '*'  | '/path' | 'https://site/path' | [ ... ]
   *  '*'                     → всегда true
   *  '/users/@192...'        → совпадает с pathname (и его подстраницами)
   *  'https://site/users/…'  → берём только pathname, сравниваем так же
   */
  function urlMatches(repurl, pathname) {
    if (!repurl || repurl === '*') return true;
    const urls = Array.isArray(repurl) ? repurl : [repurl];
    const norm = (u) => {
      if (u === '*') return '*';
      let p = u;
      try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) p = new URL(u).pathname; } catch {}
      if (!p.startsWith('/')) p = '/' + p;
      return p.replace(/\/+$/, '') || '/';
    };
    const cur = pathname.replace(/\/+$/, '') || '/';
    for (const u of urls) {
      const p = norm(u);
      if (p === '*') return true;
      if (cur === p) return true;
      if (p !== '/' && cur.startsWith(p + '/')) return true;  // подстраницы
    }
    return false;
  }
  /* Диагностика (Fw.diag()): observed — сколько мутаций увидел наблюдатель,
   * applies — сколько прогонов прошло, lastApplyMs — длительность прогона.
   * Если applies растёт пропорционально observed без действий пользователя —
   * где-то самокормление наблюдателя, ищем незащищённую запись в DOM. */
  const stats = { applies: 0, observed: 0, lastApplyAt: 0, lastApplyMs: 0 };

  /* Кэш CSS-переменных: пишем в style ТОЛЬКО реальные изменения.
   * Безусловная запись на каждый прогон давала мутации →
   * observer → applyCurrent → мутации — вечный цикл 60 раз/сек. */
  const cssVars = new Map();
  const setVar = (n, u) => {
    if (cssVars.get(n) === u) return;
    cssVars.set(n, u);
    document.documentElement.style.setProperty(`--${n}`, `url("${u}")`);
  };
  const delVar = (n) => {
    if (!cssVars.has(n)) return;
    cssVars.delete(n);
    document.documentElement.style.removeProperty(`--${n}`);
  };

    /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ПРАВИЛ
   *  Для каждого .rule(handle, ...) генерируем CSS, который ловит
   *  этого пользователя в ЛЮБОМ месте документа — профиль, друзья,
   *  чаты, упоминания — и подставляет КОНКРЕТНЫЙ URL из темы.
   * ============================================================ */
  /* Стили правил: пересобираем ТОЛЬКО когда правила менялись.
   * textContent у <style> всегда даёт childList-мутации и сбрасывает
   * весь CSS документа — записывать его каждый прогон нельзя. */
  let ruleStylesDirty = true;
  const invalidateRuleStyles = () => { ruleStylesDirty = true; };
  function syncRuleStyles() {
    if (!ruleStylesDirty) return;
    ruleStylesDirty = false;

    let el = document.getElementById('fw-rule-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-rule-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    for (const [handle, rule] of state.rules) {
      if (handle === state.selfHandle) continue;              // себя не трогаем — у нас --avatar / --avatar-frame
      const theme = state.themes[rule.theme];
      if (!theme) continue;
      const parts = resolveParts(rule.parts, theme);

      // ── Якоря: как узнать пользователя в DOM ──
      //  - относительный href       (/users/late, /users/@late, /conversations/~...)
      //  - полный href              (https://senkuro.me/users/late)
      const hrefs = [
        `/users/${handle}`,
        `/users/@${handle}`,
        ...(rule.extraHrefs || []),
      ];
      const anchors = [];
      for (const h of hrefs) {
        anchors.push(`a[href="${h}"]`);       // точный относительный
        anchors.push(`a[href$="${h}"]`);      // полный URL, оканчивающийся на этот путь
      }

      // ── Аватар ──
      if (parts.includes('avatar') && theme.avatar) {
        const sels = [];
        for (const a of anchors) {
          for (const s of AVATAR_SELECTORS) sels.push(`${a} ${s}`);
        }
        // фолбэк для мест, где ссылка ведёт не на профиль (превью в друзьях на твоём профиле,
        // тултипы, hover-карточки) — ловим по alt == display name
        if (rule.alt) sels.push(`img[alt="${rule.alt}"]`);

        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatar}") !important;\n  object-fit: cover !important;\n}`);
      }

      // ── Рамка ──
      if (parts.includes('avatarFrame') && theme.avatarFrame) {
        const sels = [];
        for (const a of anchors) {
          for (const s of FRAME_SELECTORS) sels.push(`${a} ${s}`);
        }
        out.push(`${sels.join(',\n')} {\n  content: url("${theme.avatarFrame}") !important;\n  object-fit: contain !important;\n}`);
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

/*  pageBackground(selector, repurl, url)
 *    repurl: путь | '*' (как в urlMatches) плюс спец-скоуп '@pages' —
 *            ВСЕ не-профильные страницы (главная, каталог, гильдии...).
 *            Профили не затрагиваются — у каждого пользователя своя тема.
 *    url:    ссылка на картинку ИЛИ '@self' — обои своей темы; разрешаются
 *            на каждый прогон, так что смена темы меняет и фон.
 *    Видео в background не положить: '@self' с видео идёт через наш
 *    постоянный слой applyWallpaperVideo (data-fw-wp-active).
 *  Пока фон активен на текущем пути, на <html> стоит атрибут
 *  data-fw-page-bg-active — зацепка для CSS (спрятать видео-обои сайта). */
function applyPageBackgrounds() {
    const pathname = location.pathname;
    const isProfile = /^\/users\/@?[^/?#]+/.test(pathname);
    const isSelfProfile = getContext().kind === 'self';
    let bgVideoUrl = null;
    const selfRule  = state.rules.get(state.selfHandle);
    const selfWallpaper = (selfRule && state.themes[selfRule.theme]?.wallpaper) || null;

    let anyMatch = false;

    for (const [selector, rule] of state.pageBackgrounds) {
        const match = rule.repurl === '@pages' ? !isProfile
                    : urlMatches(rule.repurl, pathname);
        if (match) anyMatch = true;

        // '@self' → обои своей темы. Только на своём профиле:
        // обои не должны расползаться по главной и чатам.
        const url = (rule.url === '@self')
          ? (isSelfProfile ? selfWallpaper : null)
          : rule.url;

        const els = document.querySelectorAll(selector);
        els.forEach(el => {
            if (match && url && !isVideo(url)) {
                // пишем только если нашего фона нет (или SPA его затёр);
                // сравниваем с РАЗРЕШЁННЫМ url — '@self' сам по себе в style не попадает
                if (el.dataset.fwPageBg === '1' && el.style.cssText.includes(url)) return;
                el.style.setProperty(
                    'background',
                    `url("${url}") center / cover no-repeat`,
                    'important'
                );
                el.dataset.fwPageBg = '1';
            } else if (el.hasAttribute('data-fw-page-bg')) {
                el.style.removeProperty('background');
                el.removeAttribute('data-fw-page-bg');
            }
        });

        if (match && url && isVideo(url)) bgVideoUrl = url;
    }

    // зацепка для CSS: прятать родные видео-обои сайта, когда наш фон активен
    const html = document.documentElement;
    if (anyMatch) { if (!html.hasAttribute('data-fw-page-bg-active')) html.setAttribute('data-fw-page-bg-active', ''); }
    else html.removeAttribute('data-fw-page-bg-active');

    return bgVideoUrl;
  }

  /* ── Слой обоев: одно решение на прогон ────────────────────────────
   *  Раньше applyWallpaper() гасил слой, а applyPageBackgrounds() снова
   *  его зажигал — на КАЖДЫЙ applyCurrent. Итог: display:none/block
   *  (и перезагрузка видео) — мигание. Теперь решение принимается один
   *  раз и применяется один раз.                                      */
  function setWallpaperLayer(url) {
    const want = url || null;
    if (want === wpWanted) return;        // ничего не изменилось — не трогаем DOM
    wpWanted = want;
    if (want) applyWallpaperVideo(want);
    else clearWallpaperVideo();
  }

  function clearRuleStyles() {
    const el = document.getElementById('fw-rule-styles');
    if (el) el.textContent = '';
  }
  
      /* ============================================================
   *  ДИНАМИЧЕСКИЕ СТИЛИ ДЛЯ КАРТОЧЕК (replacecards)
   *  repurl задаёт, где применять замену:
   *    '*'                     — везде
   *    '/users/@192...'        — только на этой странице (и её подстраницах)
   *    'https://site/…'        — то же, берётся только pathname
   *    [ '/users/@…', '/cards/…' ] — несколько путей
   *  Если repurl не задан — считается '*' (обратная совместимость).
   * ============================================================ */
  /* Стили карточек: пересборка только при изменении правил
   * или смене пути (repurl скоупит по pathname). */
  let cardStylesDirty = true;
  let cardStylesPath = null;
  function syncCardStyles() {
    const path = location.pathname;
    if (!cardStylesDirty && cardStylesPath === path) return;
    cardStylesDirty = false;
    cardStylesPath = path;

    let el = document.getElementById('fw-card-styles');
    if (!el) {
      el = document.createElement('style');
      el.id = 'fw-card-styles';
      (document.head || document.documentElement).appendChild(el);
    }

    const out = [];
    const pathname = location.pathname;

    for (const [slug, data] of state.cardReplaces) {
      if (!slug) continue;
      if (!urlMatches(data.repurl, pathname)) continue;     // ← скоуп по repurl

      const href    = `/cards/${slug}`;
      const anchors = [`a[href="${href}"]`, `a[href$="${href}"]`];

      // ── Картинка ──
      if (data.img) {
        const sels = anchors.map(a => `${a} img`);
        out.push(`${sels.join(',\n')} {\n  content: url("${data.img}") !important;\n}`);
      }

      // ── Название (только в модалке превью коллекции) ──
      if (data.name) {
        const safeName = String(data.name)
          .replace(/\\/g, '\\\\')
          .replace(/'/g, "\\'");

        const spanSels  = anchors.map(a => `.modal-coll-card__inner ${a} .card-name > span:first-child`);
        const afterSels = spanSels.map(s => `${s}::after`);

        out.push(`${spanSels.join(',\n')} {\n  font-size: 0 !important;\n}`);
        out.push(
          `${afterSels.join(',\n')} {\n` +
          `  font-size: 1.4rem !important;\n` +
          `  content: '${safeName}' !important;\n` +
          `}`
        );
      }
    }
    const css = out.join('\n');
    if (el.textContent !== css) el.textContent = css;   // запись только при изменении
  }

  function clearCardStyles() {
    const el = document.getElementById('fw-card-styles');
    if (el) el.textContent = '';
  }

  /* ============================================================
   *  БАННЕР — работаем с ЖИВЫМ элементом сайта, узлы не подменяем
   *
   *  Почему нельзя заменять элемент через replaceWith и
   *  восстанавливать его из outerHTML-снапшота (старый вариант):
   *  SPA держит ссылку на свой узел. После replaceWith он
   *  продолжал обновлять уже удалённый <img>, поэтому его
   *  собственный баннер больше не подставлялся, а снапшот,
   *  снятый на ПРЕДЫДУЩЕЙ странице (твоём профиле), навсегда
   *  оставался в DOM — отсюда «мой баннер и мой alt» на чужих
   *  профилях.
   *
   *  - тема-картинка → меняем только src у живого <img>: при
   *    навигации SPA сам выставит правильные src/alt баннера
   *    нового владельца профиля.
   *  - тема-видео    → живой <img> прячем (display:none), рядом
   *    вставляем свой <video>; узел сайта остаётся в DOM и
   *    продолжает обновляться SPA.
   *  - clearBanner   → убирает только СВОИ элементы, снимает
   *    прячет-маркеры. НИКАКИХ восстановлений из снапшотов.
   * ============================================================ */
  function unhideBannerBase(base) {
    if (!base || !base.dataset.fwBannerHidden) return;
    base.style.display = base.dataset.fwBannerPrevDisplay || '';
    delete base.dataset.fwBannerHidden;
    delete base.dataset.fwBannerPrevDisplay;
  }

  function hideBannerBase(base) {
    if (!base || base.dataset.fwBannerHidden) return;
    base.dataset.fwBannerPrevDisplay = base.style.display || '';
    base.style.display = 'none';
    base.dataset.fwBannerHidden = '1';
    delete base.dataset.fwBannerApplied;
  }

  function clearBanner() {
    delVar('banner');

    // убираем только СВОИ вставленные элементы
    document.querySelectorAll('[data-fw-banner-applied]').forEach(el => {
      if (el.tagName === 'VIDEO' || el.dataset.fwBannerForeign === '1') el.remove();
      else delete el.dataset.fwBannerApplied;    // живой img сайта — только снимаем маркер
    });

    // возвращаем спрятанные нами элементы сайта (src НЕ трогаем —
    // при навигации SPA сам поставит баннер текущей страницы)
    document.querySelectorAll('[data-fw-banner-hidden]').forEach(unhideBannerBase);
  }

  function applyBanner(url) {
    if (!url) return clearBanner();

    const wantVid = isVideo(url);

    // наш след от прошлого применения (может висеть и на живом img сайта)
    let ours = document.querySelector('[data-fw-banner-applied]');
    if (ours && !ours.isConnected) { ours.remove(); ours = null; }

    // Vue мог пересоздать родной баннер (поллинг, перерисовка): новый <img>
    // появляется ВИДИМЫМ, а быстрые пути ниже его не прячут — до медленного
    // прогона (для видео-темы — навсегда) рядом с нашим баннером торчит
    // родной. Прячем «беглецов» сразу; записи идемпотентны и observer
    // (childList) не кормят.
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el === ours || el.dataset.fwBannerHidden) continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      hideBannerBase(el);
    }

    // ── 1. Быстрые пути: тип баннера совпадает с уже установленным ──
    if (ours && wantVid && ours.tagName === 'VIDEO') {
      if (ours.dataset.fwBannerApplied !== url) {
        ours.dataset.fwBannerApplied = url;
        ours.src = url;
        ours.load();
        playWhenReady(ours);
      }
      delVar('banner');
      return;
    }
    if (ours && !wantVid && ours.tagName === 'IMG') {
      // правим ТОЛЬКО src — узел остаётся родным для SPA
      if (ours.getAttribute('src') !== url) ours.setAttribute('src', url);
      if (ours.dataset.fwBannerApplied !== url) ours.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // ── 2. Смена типа / первый запуск ──
    if (ours && (ours.tagName === 'VIDEO' || ours.dataset.fwBannerForeign === '1')) {
      ours.remove();                            // наш старый вставленный элемент
      ours = null;
    }

    // база: спрятанный нами элемент сайта или живой баннер по селектору.
    // СВОИ вставки (integrated-баннер) базой быть не могут: они стоят первыми
    // в .client-top, querySelector находил их раньше живого баннера сайта,
    // видеобаннер вставлялся ВНУТРЬ integrated-блока и удалялся вместе с ним
    // в applyIntegratedBanner — у пользователей со своим фото-баннером
    // видеобаннер так и не появлялся.
    let base = null;
    for (const el of document.querySelectorAll('[data-fw-banner-hidden]')) {
      if (el.isConnected && !el.closest('[data-fw-integrated-banner]')) { base = el; break; }
    }
    if (!base) {
      for (const el of document.querySelectorAll(state.selectors.banner)) {
        if (el.dataset.fwBannerHidden) continue;
        if (el.closest('[data-fw-integrated-banner]')) continue;
        if (el.tagName === 'IMG' || el.tagName === 'VIDEO') { base = el; break; }
      }
    }
    if (!base) return;                          // баннера в DOM нет — нечего менять

    if (wantVid) {
      const v = document.createElement('video');
      if (base.className) v.className = base.className;
      if (base.getAttribute('style')) v.setAttribute('style', base.getAttribute('style'));
      Object.assign(v, { autoplay: true, loop: true, muted: true, playsInline: true, preload: 'auto' });
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.src = url;
      v.dataset.fwBannerApplied = url;
      base.parentNode.insertBefore(v, base.nextSibling);
      v.load();
      playWhenReady(v);
      hideBannerBase(base);                     // прячем, но НЕ удаляем
      delVar('banner');
      return;
    }

    // тема-картинка
    if (base.tagName === 'IMG') {
      unhideBannerBase(base);
      if (base.getAttribute('src') !== url) base.setAttribute('src', url);
      if (base.dataset.fwBannerApplied !== url) base.dataset.fwBannerApplied = url;
      setVar('banner', url);
      return;
    }

    // база — видео сайта: прячем его, рядом вставляем свой img
    const im = document.createElement('img');
    if (base.className) im.className = base.className;
    if (base.getAttribute('style')) im.setAttribute('style', base.getAttribute('style'));
    im.src = url;
    im.dataset.fwBannerApplied = url;
    im.dataset.fwBannerForeign = '1';
    base.parentNode.insertBefore(im, base.nextSibling);
    hideBannerBase(base);
    setVar('banner', url);
  }

  /* ============================================================
   *  ОБОИ — image через background: var(--wallpaper);
   *  video — СОБСТВЕННЫЙ постоянный <video>-слой.
   *
   *  Почему не свапать источник у родного
   *  video.wallpaper-wrapper-media (предыдущие варианты):
   *  Vue при каждой навигации пересоздаёт/перепатчит элемент —
   *  наш src сбрасывался, webm грузился заново, и на время
   *  загрузки оставался виден кадр родных обоев → «мигание» при
   *  кликах по nav bar.
   *
   *  Схема теперь: свой <video id="fw-wallpaper-video"> живёт
   *  ПОСТОЯННО (вне Vue) и переживает любые навигации. Показываем
   *  его (атрибут data-fw-wp-active на <html>) только когда кадр
   *  реально готов (loadeddata) — до этого видны родные обои,
   *  «пустого» кадра нет. Родной элемент сайта не трогаем вовсе —
   *  CSS прячет его, пока активен наш слой.
   * ============================================================ */
  function playWhenReady(v) {
    const go = () => { const p = v.play(); if (p && p.catch) p.catch(() => {}); };
    v.addEventListener('loadeddata', go, { once: true });
    setTimeout(go, 2000);                       // если событие уже проскочило
    go();
  }

  const wpLayer = { url: null };
  // ЖЕЛАЕМЫЙ слой обоев на текущий прогон. Меняется только когда меняется
  // решение (тема/фон), а не на каждом applyCurrent.
  let wpWanted = null;

  function ensureFwWpVideo() {
    let v = document.getElementById('fw-wallpaper-video');
    if (v && v.isConnected) return v;
    v = document.createElement('video');
    v.id = 'fw-wallpaper-video';
    v.loop = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('preload', 'auto');
    // ВАЖНО: живёт в <body> ВНЕ Vue-поддерева. Прежняя вставка «рядом с
    // .wallpaper-wrapper» ломала мобильную версию: Vue при перерисовке сносил
    // слой вместе с поддеревом, а applyWallpaperVideo по короткому пути
    // (wpLayer.url совпал) «оживлял» ПУСТОЙ элемент — на <html> висел
    // data-fw-wp-active при отсутствии src у видео (см. LATE_mobile.html).
    (document.body || document.documentElement).appendChild(v);
    return v;
  }

  function showFwWpVideo(v) {
    const html = document.documentElement;
    // setAttribute с тем же значением всё равно даёт мутацию — только переход
    if (!html.hasAttribute('data-fw-wp-active')) html.setAttribute('data-fw-wp-active', '');
    if (v.paused) playWhenReady(v);
  }

  function hideFwWpVideo(v) {
    // removeAttribute отсутствующего атрибута — no-op без мутации
    document.documentElement.removeAttribute('data-fw-wp-active');
    if (v && !v.paused) v.pause();
  }

  function applyWallpaperVideo(url) {
    const v = ensureFwWpVideo();

    // Показываем слой только когда файл реально загружен (loadeddata):
    // до этого видны родные обои сайта, "пустого" кадра нет.
    const show = () => {
      if (wpLayer.url !== url) return;          // пока грузили, тема сменилась
      showFwWpVideo(v);
    };

    // Тот же файл, что уже играет — НЕ перезагружаем: именно это убирает
    // мигание при навигации. Проверяем ИМЕННО src элемента, а не
    // wpLayer.url: wpLayer.url обнуляется в clearWallpaperVideo(), и
    // старая проверка приводила к перезагрузке видео (v.src=...; v.load())
    // на КАЖДЫЙ прогон — чёрный кадр = мигание.
    if (v.getAttribute('src') === url) {
      wpLayer.url = url;
      if (v.readyState >= 2) show();
      else v.addEventListener('loadeddata', show, { once: true });
      return;
    }

    wpLayer.url = url;
    v.addEventListener('loadeddata', show, { once: true });
    v.addEventListener('error', () => {
      if (wpLayer.url === url) console.warn('[fw] wallpaper: не загрузилось', url);
    }, { once: true });
    v.src = url;
    v.load();
  }

  function clearWallpaperVideo() {
    wpLayer.url = null;
    const v = document.getElementById('fw-wallpaper-video');
    if (v) hideFwWpVideo(v);
    // родные обои сайта не трогаем — Vue сам показывает актуальные
  }

  function applyWallpaper(url) {
    // НЕ трогаем видео-слой здесь: его включает/выключает setWallpaperLayer
    // в конце applyCurrent — один раз за прогон, по общему решению.
    if (!url) {
      delVar('wallpaper');
      document.documentElement.removeAttribute('data-wallpaper-kind');
      return;
    }
    if (isImage(url)) {
      if (document.documentElement.dataset.wallpaperKind !== 'image') {
        document.documentElement.dataset.wallpaperKind = 'image';
      }
      setVar('wallpaper', url);
    } else if (isVideo(url)) {
      document.documentElement.removeAttribute('data-wallpaper-kind');
      delVar('wallpaper');
    }
  }

  function clearWallpaper() {
    delVar('wallpaper');
    document.documentElement.removeAttribute('data-wallpaper-kind');
    clearWallpaperVideo();
  }
  
      /* ============================================================
   *  ИНТЕГРИРОВАННЫЙ БАННЕР (theme.integrateBanner === true)
   *  Только для чужих профилей (ctx.kind === 'user').
   *  По контракту: при integrateBanner === true родного баннера
   *  в DOM НЕТ — прятать нечего, ничего не скрываем.
   *
   *  Вставляет в .client-top ПЕРВЫМ элементом:
   *    <div class="banner-wrapper client-bg" data-fw-integrated-banner>
   *      <img src="..." alt="$username's banner" class="client-bg__cover" data-fw-banner>
   *    </div>
   *
   *  Пока активен — на <html> вешается data-fw-integrated-banner-active,
   *  чтобы CSS поправил margin-top у .container--wallpaper.
   * ============================================================ */
  function applyIntegratedBanner(theme, ctx) {
    const top  = document.querySelector('.client-top');
    const html = document.documentElement;

    if (!top) {
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    let el = top.querySelector('[data-fw-integrated-banner]');

    const eligible = ctx && ctx.kind === 'user'
      && theme
      && theme.integrateBanner === true
      && theme.banner
      && isImage(theme.banner);

    if (!eligible) {
      if (el) el.remove();
      html.removeAttribute('data-fw-integrated-banner-active');
      return;
    }

    const rule    = state.rules.get(ctx.handle);
    const altText = (rule?.alt || ctx.handle) + "'s banner";

    if (!el) {
      el = document.createElement('div');
      el.className = 'banner-wrapper client-bg';
      el.setAttribute('data-fw-integrated-banner', '');
      el.innerHTML = '<img class="client-bg__cover" data-fw-banner="">';
      top.insertBefore(el, top.firstChild);      // именно первым элементом
    }

    const img = el.querySelector('img');
    if (img) {
      if (img.getAttribute('src') !== theme.banner) img.src = theme.banner;
      if (img.getAttribute('alt') !== altText)     img.alt = altText;
    }

    if (!html.hasAttribute('data-fw-integrated-banner-active')) {
      html.setAttribute('data-fw-integrated-banner-active', '');
    }
  }
  
    /* ============================================================
   *  ЭМОДЗИ-СТАТУС рядом с именем (только на своём профиле)
   *  Вставляет в .client-header > header ВТОРЫМ элементом:
   *    <span class="emoji-status"><img src="..." alt=""></span>
   *  Источник — theme.emoji. Если не задан — не вставляем.
   * ============================================================ */
  function applyEmojiStatus(theme, ctx) {
    const header = document.querySelector('.client-header > header');
    const existing = document.querySelector('[data-fw-emoji]');

    const eligible = ctx && ctx.kind === 'self'
      && theme
      && theme.emoji
      && isImage(theme.emoji);

    if (!eligible) {
      if (existing) existing.remove();
      return;
    }

    if (!header) return;

    let el = existing && existing.closest('.client-header > header') ? existing : null;
    if (!el) {
      el = document.createElement('span');
      el.className = 'emoji-status';
      el.setAttribute('data-fw-emoji', '');
      el.innerHTML = '<img alt="">';

      // вставить вторым элементом: сразу после <h1>, если он есть
      const h1 = header.querySelector('h1');
      if (h1 && h1.nextSibling) header.insertBefore(el, h1.nextSibling);
      else if (h1)               header.appendChild(el);
      else                       header.insertBefore(el, header.firstChild);
    }

    const img = el.querySelector('img');
    if (img && img.getAttribute('src') !== theme.emoji) img.src = theme.emoji;
  }

  /* ============================================================
   *  ПРОФИЛЬ — ищем .client-panel__avatar и его содержимое
   * ============================================================ */
  function findProfileAvatar() {
    const link = document.querySelector(state.selectors.profileAvatarLink);
    if (!link) return null;
    // селектор [alt=] — синтаксическая ошибка (бросает исключение и
    // ломает весь applyCurrent, если .avatar не найден)
    const avatar = link.querySelector('.avatar') || link.querySelector('.avatar-wrapper');
    if (!avatar) return null;
    return {
      link,
      avatar,
      frame:     avatar.querySelector('.avatar-frame img[alt="avatar frame"]'),
      imgAvatar: avatar.querySelector('.avatar-pic img:not([alt="avatar frame"])'),
      wrapper:   avatar.querySelector('.avatar-wrapper'),
    };
  }

  /* Маркер: атрибут стоит РОВНО на owner (или снят со всех при
   * owner = null). removeAttribute отсутствующего — no-op без
   * мутации, setAttribute — только если маркера ещё нет. Так
   * повторный прогон ничего не пишет и не кормит observer. */
  function setMarker(attr, owner) {
    document.querySelectorAll(`[${attr}]`).forEach(el => {
      if (el !== owner) el.removeAttribute(attr);
    });
    if (owner && !owner.hasAttribute(attr)) owner.setAttribute(attr, '');
  }

  function unmarkProfile() {
    setMarker('data-fw-profile', null);
    setMarker('data-fw-avatar', null);
    setMarker('data-fw-avatar-bg', null);
    setMarker('data-fw-frame', null);
    delVar('user-avatar');
    delVar('user-frame');
  }

  function markProfile(theme, parts) {
    const ctx = getContext();
    const active = theme && (ctx.kind === 'user' || ctx.kind === 'self')
      ? findProfileAvatar() : null;
    if (!active) return unmarkProfile();

    const { link, frame, imgAvatar, wrapper } = active;

    setMarker('data-fw-profile', link);

    // аватар: маркер на img, либо (если картинки нет) на wrapper-фолбэк
    if (parts.includes('avatar') && theme.avatar) {
      setVar('user-avatar', theme.avatar);
      setMarker('data-fw-avatar', imgAvatar);
      setMarker('data-fw-avatar-bg', imgAvatar ? null : wrapper);
    } else {
      delVar('user-avatar');
      setMarker('data-fw-avatar', null);
      setMarker('data-fw-avatar-bg', null);
    }

    // рамка
    if (parts.includes('avatarFrame') && theme.avatarFrame) {
      setVar('user-frame', theme.avatarFrame);
      setMarker('data-fw-frame', frame);
    } else {
      delVar('user-frame');
      setMarker('data-fw-frame', null);
    }
  }

  /* ============================================================
   *  КОНТЕКСТ И ПРАВИЛА
   * ============================================================ */
  /* Разделы сайта, у которых СВОЯ обложка в шапке: туда СВОЙ баннер
   * пользователя не ставим — гильдии всегда несут свой баннер/логотип.
   * На этих страницах тема работает только для обоев и аватарки.
   * Появятся другие такие разделы (ивенты, кланы...) — добавить regex в список. */
  const BANNER_OWNER_PATHS = [
    /^\/guilds(\/|$)/,
  ];

  function getContext() {
    const path = location.pathname;
    const m = path.match(/^\/users\/@?([^/?#]+)/);
    if (m) {
      const handle = decodeURIComponent(m[1]);
      if (state.selfHandle && handle === state.selfHandle) return { kind: 'self', handle };
      return { kind: 'user', handle };
    }
    if (BANNER_OWNER_PATHS.some(re => re.test(path))) return { kind: 'page', ownsBanner: true };
    return { kind: 'page' };
  }

  function resolveParts(spec, theme) {
    if (!theme) return [];
    if (spec == null) spec = 'all';
    const list = typeof spec === 'string'
      ? (PRESETS[spec] ?? [spec])
      : Array.isArray(spec) ? spec : [];
    return list.filter(p => theme[p]);
  }

  /* ============================================================
   *  АВТОТЕМА ПО СОДЕРЖИМОМУ ПРОФИЛЯ (setuserstheme)
   *  Если на странице профиля найден selector:
   *    - у владельца НЕТ своего баннера → тема cfg.integrate
   *      (наш баннер интегрируется в страницу);
   *    - свой баннер ЕСТЬ → тема cfg.nointegrate (не интегрируется).
   *  Работает только на чужих профилях БЕЗ правила .rule/.ruleset
   *  (явные правила всегда имеют приоритет).
   * ============================================================ */
  function profileHasOwnBanner() {
    for (const el of document.querySelectorAll(state.selectors.banner)) {
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      if (el.closest('[data-fw-integrated-banner]')) continue;   // наша вставка — не «свой»
      return true;    // любой родной баннер сайта, даже спрятанный нами ранее
    }
    return false;
  }

  function resolveAutoTheme() {
    if (!state.autoThemes.size) return null;
    for (const [selector, cfg] of state.autoThemes) {
      if (!document.querySelector(selector)) continue;         // маркера нет — мимо
      const name  = profileHasOwnBanner() ? cfg.nointegrate : cfg.integrate;
      const theme = name ? state.themes[name] : null;
      return theme ? { theme, parts: cfg.parts } : null;
    }
    return null;
  }

    function applyCurrent() {
    const t0 = performance.now();
    stats.applies++;
    stats.lastApplyAt = Date.now();

    // 0) Пересобрать CSS правил — тогда «чужие» темы работают везде
    syncRuleStyles();
    syncCardStyles();

    const ctx = getContext();
    const selfRule  = state.rules.get(state.selfHandle);
    const selfTheme = selfRule && state.themes[selfRule.theme];

    // 1) Своя мини-аватарка в навбаре — везде
    if (selfTheme) {
      if (selfTheme.avatar)      setVar('avatar', selfTheme.avatar);
      if (selfTheme.avatarFrame) setVar('avatar-frame', selfTheme.avatarFrame);
    }

    // 2) Тема для текущей страницы
    let pageTheme = null;
    let pageParts = [];

    if (ctx.kind === 'page') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? state.globalParts.filter(p => selfTheme[p]) : [];
      // ОБОИ — только в своём профиле. Иначе слой #fw-wallpaper-video
      // (fixed, inset:0) перекрывал обои на главной, в чатах и везде.
      pageParts = pageParts.filter(p => p !== 'wallpaper');
      // Гильдии и другие разделы со своей обложкой: часть 'banner' выпадает,
      // чтобы наш баннер не подменял их собственный. applyBanner(null) при
      // этом заодно чистит маркеры старой версии, если она успела
      // подменить баннер гильдии до обновления.
      if (ctx.ownsBanner) pageParts = pageParts.filter(p => p !== 'banner');
    } else if (ctx.kind === 'self') {
      pageTheme = selfTheme;
      pageParts = selfTheme ? resolveParts(selfRule.parts, selfTheme) : [];
    } else {
      const rule = state.rules.get(ctx.handle);
      pageTheme = rule && state.themes[rule.theme];
      if (pageTheme) {
        pageParts = resolveParts(rule.parts, pageTheme);
        // чужие профили: обои темы НЕ применяем (только аватар/рамка/баннер)
        pageParts = pageParts.filter(p => p !== 'wallpaper');
      } else {
        // setuserstheme: автотема по содержимому профиля (нижний приоритет)
        const auto = resolveAutoTheme();
        if (auto) {
          pageTheme = auto.theme;
          pageParts = resolveParts(auto.parts, pageTheme).filter(p => p !== 'wallpaper');
        }
      }
    }

    // 3) Решаем, идём ли через «интегрированный баннер» (только для чужих профилей)
    const useIntegrated = ctx.kind === 'user'
      && pageTheme?.integrateBanner === true
      && pageTheme.banner
      && isImage(pageTheme.banner);

    // 4) Интегрированный баннер — СНАЧАЛА вставка/удаление. Если убрать его
    //    после applyBanner, его <img> успевает перехватить выбор базы и
    //    видеобаннер вставляется внутрь integrated-блока, а затем удаляется
    //    вместе с ним (см. applyBanner).
    applyIntegratedBanner(useIntegrated ? pageTheme : null, ctx);

    // 5) Баннер и обои
    //    Если интегрированный — обычный механизм (--banner / видео-свап) не трогаем
    applyBanner(useIntegrated
      ? null
      : (pageParts.includes('banner') && pageTheme?.banner ? pageTheme.banner : null));

    // ОБОИ темы: только в своём профиле (см. фильтр pageParts выше)
    const themeWallpaper = (pageParts.includes('wallpaper') && pageTheme?.wallpaper)
      ? pageTheme.wallpaper : null;
    applyWallpaper(themeWallpaper);

    // 6) Маркеры профиля
    if (ctx.kind === 'self' || ctx.kind === 'user') {
      markProfile(pageTheme, pageParts);
    } else {
      unmarkProfile();
    }
    // 7) Эмодзи-статус рядом с именем (только self)
    applyEmojiStatus(ctx.kind === 'self' ? selfTheme : null, ctx);

    // 8) Фоны страниц (pageBackground) — строго ПОСЛЕ applyWallpaper: иначе
    //    на не-профильных страницах clearWallpaper() от applyWallpaper(null)
    //    гасил '@self'-видео-слой, только что включённый фоном страницы.
    const bgVideo = applyPageBackgrounds();

    // Слой обоев: фон страницы важнее темы, но решение — одно на прогон
    setWallpaperLayer(bgVideo || (isVideo(themeWallpaper) ? themeWallpaper : null));

    stats.lastApplyMs = Math.round(performance.now() - t0);
    if (state.debug) {
      console.log('[fw] apply', ctx.kind + (ctx.handle ? ':' + ctx.handle : ''),
        '| banner:', (ctx.kind === 'page' && ctx.ownsBanner) ? 'guild — свой'
                  : (pageParts.includes('banner') && pageTheme?.banner ? 'тема' : '—'),
        '| wallpaper:', pageParts.includes('wallpaper') && pageTheme?.wallpaper ? 'тема' : '—',
        '| pageBg:', state.pageBackgrounds.size ? 'on' : 'off',
        '| ' + stats.lastApplyMs + 'ms');
    }
  }

  /* ============================================================
   *  РЕАКТИВНОСТЬ
   * ============================================================ */
  let lastUrl = location.href;
  let rafId = 0;

  function scheduleApply() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; applyCurrent(); });
  }

  function onMaybeNavigate() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      scheduleApply();
    }
  }

  // Navigation API — pushState / back / forward в современных SPA
  if (globalThis.navigation?.addEventListener) {
    navigation.addEventListener('navigatesuccess', () => {
      lastUrl = location.href;
      scheduleApply();
    });
  }
  window.addEventListener('popstate', onMaybeNavigate);

  // DOM-мутации — перерисовки SPA + смена URL вместе с ними
  const obs = new MutationObserver(() => {
    stats.observed++;
    onMaybeNavigate();
    scheduleApply();
  });
  const startObs = () => obs.observe(document.body, { childList: true, subtree: true });
  if (document.body) startObs();
  else document.addEventListener('DOMContentLoaded', startObs, { once: true });

  // Страховка: раз в секунду проверяем URL (для навигаций без DOM-мутаций)
  setInterval(onMaybeNavigate, 1000);

  scheduleApply();

  /* ============================================================
   *  ПУБЛИЧНОЕ API
   * ============================================================ */
  return {
    /* темы */
    addTheme(name, data) { state.themes[name] = data; invalidateRuleStyles(); scheduleApply(); return this; },
    registerThemes(map)  {
			Object.assign(state.themes, map);
			invalidateRuleStyles();
			scheduleApply();
			return this;
		},
    removeTheme(name)    { delete state.themes[name]; invalidateRuleStyles(); scheduleApply(); return this; },

    /* кто я */
    setSelf(handle) { state.selfHandle = handle; invalidateRuleStyles(); scheduleApply(); return this; },

    /* своя тема */
    selfTheme(name, parts = 'all') {
      if (!state.selfHandle) { console.warn('[fw] setSelf first'); return this; }
      state.rules.set(state.selfHandle, { theme: name, parts });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* правила для других
     * rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null)
     *  extraHrefs — дополнительные href (напр. /conversations/~ID), где узнавать пользователя
     *  alt        — display name для мест, где ссылка ведёт не на профиль (превью в друзьях)
     */
    rule(handle, themeName, parts = 'all', extraHrefs = [], alt = null) {
      if (themeName == null) state.rules.delete(handle);
      else state.rules.set(handle, { theme: themeName, parts, extraHrefs, alt });
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },
    removeRule(handle) { state.rules.delete(handle); invalidateRuleStyles(); scheduleApply(); return this; },

    /* ── ПАКЕТ ПРАВИЛ: одна тема на несколько пользователей ──
     * Было:  .rule('shiruho','adept','all',[],'Zarnoe')
     *        .rule('negezor','adept','all',[],'Negezor') …
     * Стало: .ruleset('adept','all',{ shiruho:'Zarnoe', negezor:'Negezor', … })
     *   map: handle → alt (display name для img[alt="…"]) | null |
     *        { alt, extraHrefs }
     *   .ruleset(null, parts, {…}) — удалить правила перечисленных handle
     */
    ruleset(themeName, parts = 'all', map = {}) {
      for (const [handle, v] of Object.entries(map || {})) {
        if (themeName == null) { state.rules.delete(handle); continue; }
        const alt   = (v && typeof v === 'object') ? (v.alt ?? null) : (v ?? null);
        const extra = (v && typeof v === 'object') ? (v.extraHrefs ?? []) : [];
        state.rules.set(handle, { theme: themeName, parts, extraHrefs: extra, alt });
      }
      invalidateRuleStyles();
      scheduleApply();
      return this;
    },

    /* ── АВТОТЕМА ПО ПРОФИЛЮ ──
     * setuserstheme({ integrate: 'podsos', noinegrate: 'podsos_no_banner' },
     *               'all', '.client-header__ver')
     * На чужом профиле, у которого НЕТ темы через .rule/.ruleset:
     *   - селектор найден и своего баннера нет → тема integrate
     *     (наш баннер интегрируется в страницу);
     *   - селектор найден и свой баннер есть → тема noinegrate
     *     (не интегрируется, баннер подменяется обычным механизмом).
     * Ключи: integrate — обязателен, noinegrate (или nointegrate) — нет.
     * Сброс: .setuserstheme(null, null, '.client-header__ver')
     */
    setuserstheme(themes, parts = 'all', selector = null) {
      if (!selector) { console.warn('[fw] setuserstheme: нужен selector'); return this; }
      if (!themes) { state.autoThemes.delete(selector); scheduleApply(); return this; }
      state.autoThemes.set(selector, {
        integrate:   themes.integrate   ?? null,
        nointegrate: themes.noinegrate ?? themes.nointegrate ?? null,
        parts,
      });
      scheduleApply();
      return this;
    },
    
    /* ── фоны отдельных страниц ──
		 * pageBackground(selector, repurl, url)
		 *  selector — CSS-селектор элемента (например '.wrapper')
		 *  repurl   — где применять: '*' | '@pages' | '/conversations' | [ '/a', '/b' ]
		 *  url      — ссылка на картинку, либо '@self' — обои своей темы
		 *  Чтобы убрать: pageBackground('.wrapper')  без url
		 */
		pageBackground(selector, repurl, url) {
		    if (!url) state.pageBackgrounds.delete(selector);
		    else state.pageBackgrounds.set(selector, { repurl, url });
		    applyPageBackgrounds();
		    return this;
		},
    
    /* ── подмена карточек ──
     * replacecards({ 'slug': { name?, img? }, ... })
     *  - мерж: добавляет/обновляет указанные slug'и, остальные не трогает
     *  - если передать null — очистить всё
     *  - у slug можно сбросить одной карточки через replacecards({ 'slug': null })
     */
    replacecards(map) {
      if (!map || typeof map !== 'object') {
        state.cardReplaces.clear();
      } else {
        for (const [slug, data] of Object.entries(map)) {
          if (data == null) state.cardReplaces.delete(slug);
          else state.cardReplaces.set(slug, { ...data });
        }
      }
      cardStylesDirty = true;
      syncCardStyles();
      return this;
    },
    removeCard(slug) { state.cardReplaces.delete(slug); cardStylesDirty = true; syncCardStyles(); return this; },
    clearCards()     { state.cardReplaces.clear(); cardStylesDirty = true; syncCardStyles(); return this; },

    /* что применять на не-профильных страницах */
    globalParts(parts) { state.globalParts = parts; scheduleApply(); return this; },

    /* селекторы */
    selectors(sel) { Object.assign(state.selectors, sel); scheduleApply(); return this; },

    /* диагностика мерцания/циклов: смотри applies vs observed и lastApplyMs */
    diag() {
      return {
        ...stats,
        url: location.href,
        rules: state.rules.size,
        themes: Object.keys(state.themes).length,
        pageBackgrounds: [...state.pageBackgrounds.entries()],
        cssVars: [...cssVars.keys()],
        wpLayerUrl: wpLayer.url,
      };
    },
    /* подробный лог каждого прогона в консоль */
    debug(on = true) { state.debug = !!on; scheduleApply(); return this; },

    /* ручное применение */
    apply: applyCurrent,

    /* полный сброс всего, что мы навесили */
    reset() {
      delVar('avatar'); delVar('avatar-frame');
      clearBanner(); clearWallpaper(); unmarkProfile();
      state.pageBackgrounds.clear();

      document.querySelectorAll('[data-fw-integrated-banner]').forEach(el => el.remove());
      document.documentElement.removeAttribute('data-fw-integrated-banner-active');

      document.querySelectorAll('[data-fw-emoji]').forEach(el => el.remove());   // ← новая

      state.rules.clear();          clearRuleStyles();
      state.autoThemes.clear();
      state.cardReplaces.clear();   clearCardStyles();
    },

    /* диагностика */
    getContext,
    inspect: () => ({
      selfHandle: state.selfHandle,
      themeNames: Object.keys(state.themes),
      rules: [...state.rules.entries()].map(([h, r]) => ({ handle: h, ...r })),
      globalParts: state.globalParts,
      autoThemes: [...state.autoThemes.entries()].map(([sel, c]) => ({ selector: sel, ...c })),
      context: getContext(),
      markers: {
        profile:  document.querySelectorAll('[data-fw-profile]').length,
        avatar:   document.querySelectorAll('[data-fw-avatar]').length,
        avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
        frame:    document.querySelectorAll('[data-fw-frame]').length,
        banner:   document.querySelectorAll('[data-fw-banner]').length,
        pageBg:   document.querySelectorAll('[data-fw-page-bg]').length,
      },
      ruleStyles: (document.getElementById('fw-rule-styles')?.textContent || '').slice(0, 400),
      vars: {
        avatar:     getComputedStyle(document.documentElement).getPropertyValue('--avatar').slice(0, 40),
        avatarFrame:getComputedStyle(document.documentElement).getPropertyValue('--avatar-frame').slice(0, 40),
        banner:     getComputedStyle(document.documentElement).getPropertyValue('--banner').slice(0, 40),
        wallpaper:  getComputedStyle(document.documentElement).getPropertyValue('--wallpaper').slice(0, 40),
        userAvatar: getComputedStyle(document.documentElement).getPropertyValue('--user-avatar').slice(0, 40),
        userFrame:  getComputedStyle(document.documentElement).getPropertyValue('--user-frame').slice(0, 40),
      },
    }),
    diagnose() {
      const found = findProfileAvatar();
      return {
        ctx: getContext(),
        found: {
          link:      !!found,
          frame:     !!found?.frame,
          imgAvatar: !!found?.imgAvatar,
          wrapper:   !!found?.wrapper,
        },
        markers: {
          profile:  document.querySelectorAll('[data-fw-profile]').length,
          avatar:   document.querySelectorAll('[data-fw-avatar]').length,
          avatarBg: document.querySelectorAll('[data-fw-avatar-bg]').length,
          frame:    document.querySelectorAll('[data-fw-frame]').length,
        },
        ruleStyles: document.getElementById('fw-rule-styles')?.textContent || '',
      };
    },
  };
})();

/* Экспорт Fw в страницу: без этого Fw.diag()/Fw.reset()/Fw.debug() недоступны
 * из консоли DevTools — в песочнице Tampermonkey top-level const странице
 * не виден. unsafeWindow — реальное окно страницы; при @grant none или прямой
 * вставке скрипта это просто window. При дубле-запуске не перезаписываем
 * экспорт работающего экземпляра. */
try {
  if (!Fw.__duplicate) {
    const __target = (typeof unsafeWindow !== 'undefined') ? unsafeWindow
                   : (typeof window !== 'undefined' ? window : globalThis);
    __target.Fw = Fw;
  }
} catch (e) { /* не экспортировалось — сниппет диагностики сообщит об этом */ }

/* ============================================================
 *  THEMES
 * ============================================================ */
const THEMES_DATA = {
  main: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/379/4b14b05c6a5bbd2dedac114a527001ffef2fd9ad.webp',
    banner:      'https://mirai.senkuro.net/collectibles/41/58dfe0c91fd90edf2ae193cd84de1b7f69950273_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/56/023237e6c293d942cec4a8de2261f809bbd686a9_1920.webm',
    integrateBanner: false,
  },
  shrek: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/399/8af1120d3999d3208acd60c8c35cff2cbbab1a93.webp',
    banner:      'https://mirai.senkuro.net/collectibles/354/e5daf506564fe845d7cb1d6902e0891357ba4c35.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/279/420d51c41e20b869ee0fb7eb13cc082fbc4c13c1_1920.webm',
    integrateBanner: false,
  },
  cute_violet: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/411/5b3eeb6cac4de2e462c27c9042dc4fc33a250d11.webp',
    banner:      'https://mirai.senkuro.net/collectibles/353/e75d9d6492dda57839e7f1e81c15f3cdf0ba476c.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/290/29d778ff773cd9d6072144a8f9500f63133cf545_1920.webm',
    integrateBanner: false,
  },
  spiderman: {
    avatar:      'https://mirai.senkuro.net/collectibles/327/f8508b64f54835a7abdbd4730e466a3d59898f1e.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/440/1de53f9985b1308b55aef1a6f01cdb567fc839f4.webp',
    banner:      'https://mirai.senkuro.net/collectibles/299/256a4b7a95e2601d55021fbb9817801620d33af2_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/280/c363fa90dd0cb6eed7806124b3ab4bc3d46a6c6c_1920.webm',
    integrateBanner: false,
  },
  red: {
    avatar:      'https://i.pinimg.com/736x/25/ba/67/25ba678ba36a74bdc0d99b1ab81717df.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=e19bb859e4c75ea3ab2f2d64b0273534_l-8196710-images-thumbs&n=13',
    wallpaper:   'https://i.pinimg.com/originals/8d/b5/81/8db5811d5e570b00441fbe14484538ad.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  jane_doe: {
    avatar:      'https://mirai.senkuro.net/collectibles/185/feeb08d3018478556b351e0703e5a4d60dabe34b.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	jane_doe_full: {
    avatar:      'https://mirai.senkuro.net/collectibles/218/4841a26bb670062381e2f32c8db6f42f9b49ad20.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/253/2efd80f4c4d0f0371d9480b66e1e2b7316d0f215.webp',
    banner:      'https://mirai.senkuro.net/collectibles/356/3a2ee310220b521168e92e0fd5936c716255efb3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/60/45a3ef6d772db11b9566046785c83fee2c6fd492_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hot_vampire: {
    avatar:      'https://i.pinimg.com/236x/1c/0a/96/1c0a962a38fe640f2bf8b9100808dd79.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://sun9-45.vkuserphoto.ru/s/v1/ig2/YwpuljJQjxSlNrWl6IfZUVDdVOkPtAFnuzFxUcZA6kDsSzpcjqyPIBp-B-J3whYh3Yh2obpIsN8Zody5LtEpgNjB.jpg?as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x304,640x360,720x405,1080x607,1280x720,1440x810,2560x1440&cs=2560x0&from=bu&quality=95',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  violet_hacker: {
    avatar:      'https://cdn.fastcup.net/logos/teams/182994_89fn07do0.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/238/6c53efbf1c258418a1a131cf37dce1ade65fed20.webp',
    banner:      'https://yandex-images.clstorage.net/JT50K1Z86/3e67452znL/xRrlrbPnwPdb6SBpo8ZkrBktV7BZ7H1gkSd59JK0SmNeBIgHr_4p_C1721_NoydCiJ4y0z7Ia1PhMteAdtkin4VMpv_zuYf3Xv1rY-_caLwMYUrzQ_4lbKccBdC2imMEJCb4fOD5cfstN8cY3sQeBrCxSrcP8Q404xKzlFW7XMzBLcW4tNeJzkb2QXS70mqPOUddhXS6dRmrGh3VgZRnOwUDy2Lf9n36DBuoDePTF3a4snOtDf45Luk6jJZ1vHzo0RHJo5HClPhpz01Cj8p5rxFIcqBqkHIZuic287GlRjAmMeBj8N9v-SkjoBLi9yJ8p6t5lzTSEQzgAqCbY5tk-vsN-aSjwqjjUu5lQLv7WqUwbmG9e5pOHqAHHfujrGsMAgbBXtTvUekFC70P5_MWaoyObpI-zhUv_BK3vFaCZe3lCumvqN-7yVP8b0SM7mmeG0hcgUOFUjyAAS3iuJZOGQggyGP17GX0Gw24HMTOLFWfjGixEsY0LsIrl7RUmX3a2DbVoLDYh-tX8ntAj8xlijhEfpt9lVomkAstxqe6eDkVMcle__t9yQk2pyTAyTZlja9FqzLFMBflFoiQQqVl8uAX2qCo9Z7KRdF3fqDbVL8sdHCcR5pANI0iCPytoEUOOSn-R-n6bd4dJJk52fgKX5K4VoEIzxQC6z6xi0KiWP7SOd-ZmNO721rDYH6Xx0mTCWhUk1qBfCizMjTroL5WER4k3GTp-VLaJiKkEuHsLV6ugnOCBOcAKdUgr7RJulL53TfbtbbxpspJ93lYkt5VrTFSUbZjtHsmry8n3Z2lTzMOKOVl7vpH2iY6oDvk1wxnhLNKqSzqKDjoAYScQJ5O0Ng524O09ojwfMhBdaTQZIY5dFeNb5N8Bqs6NMGRjWI7DiT2ZffobvU5P7Er7dkXU6u5ZpIZ_TgP4BSPvXGtWf_5C9uJt8W92Gj-S0Gr7HCvKlBQgmiMXRKJIgHXhr8',
    wallpaper:   'https://sun9-72.vkuserphoto.ru/s/v1/ig2/YudmsCE7o96dpDoigkDQdRPM50cOSJD8lr74r23C_ySlDD8aaxErH7QR56dLLUxZRrpOLPQEpYKlVWhg0Znh3bUQ.jpg?quality=95&as=32x18,48x27,72x40,108x61,160x90,240x135,360x202,480x270,540x303,640x360,720x405,1080x607,1280x719,1440x809,1600x899&from=bu&u=tRa_Lf5eH2FnxG_6Ae2WePI8-YpLHF7hhFvsIdszVuE&cs=1600x0',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://i.pinimg.com/474x/4f/00/f9/4f00f9b2fc9a95033b63c58c8c601ee9.jpg',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	fuck_you2: {
    avatar:      'https://i.pinimg.com/736x/da/29/5e/da295ebf91f3f89a03174f67b07f63af.jpg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://avatars.mds.yandex.net/i?id=3bf7f10099aa804db24712799729a15f_l-5888104-images-thumbs&n=13',
    wallpaper:   'https://wallpaperswide.com/download/blood_lad_f__k_you-wallpaper-1920x1080.jpg',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
	violet_zlo: {
    avatar:      'https://mirai.senkuro.net/collectibles/427/af1b29d1876d810f8f8f5312c65eadafeb4928d3.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/315/a8fd74ca361479cb6f72a4e1df5e2c834c16bb87.webp',
    banner:      'https://images.live.vkvideo.ru/user/18551177/avatar?change_time=1699108735',
    wallpaper:   'https://avatars.mds.yandex.net/i?id=d3847fc1c9883ed2b3833caed58209c7_l-5540708-images-thumbs&n=13',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  hellowin: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/438/4614c138ffdf3c52ac3e179437c466cd2f640b9a.webp',
    banner:      'https://mirai.senkuro.net/collectibles/444/683c6f037bbe64ae0a6eafb150584161970b7c19.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/53/8bddbafc1c5bfdfbb77eb478df6a08651800b34e_1920.webm',
    integrateBanner: false,
    emoji: 'https://mirai.senkuro.net/emojis/5/303_52f4af7b613b5f1a7b34cf11371e2788e84efd49.webp',
  },
  neon: {
    avatar:      'https://mirai.senkuro.net/collectibles/228/d9063d41879066f69066b7e3912d97b8df78384f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/247/c641a61d87dd84cdeeced56708c0fd12d13eb034.webp',
    banner:      'https://mirai.senkuro.net/collectibles/67/0d65707807cc90c3cc3ef093dcf56df4c88c7068_1920.webm',
    wallpaper:   'https://mirai.senkuro.net/collectibles/2/4e25fec55be964d04633e724db6bb317cefc2c1b_1920.webm',
    integrateBanner: false,
  },
  white: {
    avatar:      'https://mirai.senkuro.net/collectibles/188/a1ced692d1d6867fa586d198e317d7daeb70a8ff.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/96/05c78024f1d1d28d9f57160baaadcd0deb90b08b.webp',
    banner:      'https://mirai.senkuro.net/collectibles/351/c8bca7aaa99b514bbc86423708a9d9c6113b5d24.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/64/79e730b65d617b74722ce0d52189523eebb2fc72_1920.webm',
    integrateBanner: false,
  },
  late: {
    avatar:      'https://mirai.senkuro.net/collectibles/106/3069871afd450aaf002ab641d3012d9a0b962b9f.jpeg',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/264/81447e84f8ba753272217acafcc35e98911d5577.webp',
    banner:      'https://mirai.senkuro.net/collectibles/443/a54ab770d5b25f7897b394ee9be19fe6b6386b60.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/52/2c3de258e816f9b97afe217c5d2cfd15ad9135ea_1920.webm',
    integrateBanner: true,
  },
	adept: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: true,
  },
	adept_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/430/b16b15156898a78109408e11485e52464542561f.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/378/68257a42eb407a88610b2249595ec59e4d8d8c77.webp',
    banner:      'https://mirai.senkuro.net/collectibles/286/ee4994de1e9bb28df1b41bbeb949494f38951fc3.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/10/a32110bd50ac822e703e489e487c7989bebdc03c_1920.webm',
    integrateBanner: false,
  },
	podsos: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: true,
  },
	podsos_no_banner: {
    avatar:      'https://mirai.senkuro.net/collectibles/142/6a411d31882ec977f7ddaa1886d7467be049dd86.webp',
    avatarFrame: 'https://mirai.senkuro.net/collectibles/377/654acc7b3215d02ce3caa13b8a34a501e87936ce.webp',
    banner:      'https://mirai.senkuro.net/collectibles/355/a9da05200ec5cff9e0065e1510e893d974e59558.jpeg',
    wallpaper:   'https://mirai.senkuro.net/collectibles/44/a8d515105e19e7acb459d39e085fb6e8a540c23c_1920.webm',
    integrateBanner: false,
  },
};

/*
Забаненные:
brutal_dick (предположительно стал: yakuza)
*/

/* ============================================================
 *  BOOTSTRAP 
 * ============================================================ */
Fw
  .registerThemes(THEMES_DATA)
  .setSelf('192400650171074054')
  .selfTheme('violet_zlo', 'all')
  .globalParts(['avatar', 'avatarFrame', 'banner', 'wallpaper'])
	.rule('late', 'late', 'all', [], 'LATE')
	.ruleset('adept', 'all', {
    shiruho: 'Zarnoe',
    negezor: 'Negezor',
    phantom: 'Phantom',
	})
	.ruleset('adept_no_banner', 'all', {
    deeaz: '𝗗𝗲𝗲𝗮𝗭',
    senkurosama: 'Senkuro Sama',
	})
  .replacecards({
    'baiafw-hayes-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/4db778cc4de6de8ccd86cce7fb782f23bdf08e3c.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'trk-nine-tailed-fox-c': {
    	name: 'Агнес Тахеон',
      img:  'https://mirai.senkuro.net/cards/characters/55436693130678819/99e669d6cb7420789839b5efec0bbd7a48cb1b1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-wangnan-ja-b': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/21a6762475072975524e9cc7956f7e8933e22133.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'te-j-raosa-d': {
    	name: 'Хан Суён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/043d2e5c02830b8573e8db5fb2fd50274ebf8d4f.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'am-rezef-hill-b': {
    	name: 'Риас Гремори',
      img:  'https://mirai.senkuro.net/cards/characters/55436689297084963/89adb699cd831745738174d255800746a4f28f18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tp-ja-hyun-a': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/3d06fe45bb4ff87c4ad06a142e263dea6a9502ab.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-raora-panthera-c': {
    	name: 'Сон Джинву',
      img:  'https://mirai.senkuro.net/cards/characters/46792549750296726/e27a44c8d60ed7d85e565bd4a15f389445e05cbc.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-shio-howl-d': {
    	name: 'Эллис фон Атараксия',
      img:  'https://mirai.senkuro.net/cards/characters/46793276925169814/7801fce80ce86bb8b13c37cbba8ab4e05f9d14ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dfd-chris-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/db040c50deb8c01c144a94f1075a5455aac6c2b4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'bumgd-shickler-f': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/8e83ee5a15c0af82920489b58ad24bd880beafb2.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tl-jeongyu-yoo-d': {
    	name: 'Нуар Джабелла',
      img:  'https://mirai.senkuro.net/cards/characters/217891963569980970/279e34b6c64dc406b8a3d30a670bd2e6b2f75eb6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'jbh-rudiger-winterwald-d': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/67795aa50e4b119e272a2580a8547a65dc49efc0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'hnr-sheska-f': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/5acb707c3c6a892f407722a77c679c7d970fe116.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'eisnw-raffael-de-baldassar-c': {
    	name: 'Мусаши',
      img:  'https://mirai.senkuro.net/cards/characters/59342567149461309/7811bf80a36728a503159b69ff066c4594985300.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmtba-enzy-d': {
    	name: 'Мио Хаймия',
      img:  'https://mirai.senkuro.net/cards/characters/209339415225452039/17d35f23cb8db509a50b0237f491b7962379898e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-yorktown-d': {
    	name: 'Тэль',
      img:  'https://mirai.senkuro.net/cards/characters/82559199631961622/545e3f347baae35530601576418d4d72e264e172.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gmt-cheongsu-d': {
    	name: 'Син Хэ Ин',
      img:  'https://mirai.senkuro.net/cards/characters/169041903982038238/f8f0ab983e6d274885f2b8baac9e475475a3ad92.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'nng-jihyuk-yoo-d': {
    	name: 'Химико Тога',
      img:  'https://mirai.senkuro.net/cards/characters/52663565831697143/7fc01dc14c765049f5d25827646ef8e9cca848c5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'uebej-layla-llewellyn-f': {
      name: 'Люсина Кусинада',
      img:  'https://mirai.senkuro.net/cards/characters/55436693398983203/bb4773aad7c05417ee841f1e2da2b02779090275.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sg-hansol-pi-f': {
    	name: 'Хомура Акэми',
      img:  'https://mirai.senkuro.net/cards/characters/46789289417134230/bf423530740ae07772f60a567ebeef3f1afd9fda.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbctma-ellen-artorius-d': {
    	name: 'Сильфиетта',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542137891/a801904f78abd87665deec664e8c59504cf4ee7d.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-air-shakur-d': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/be0d54bc052e13714d445f436e29ab208e7eed18.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tdral-diavel-f': {
    	name: 'Альбедо',
      img:  'https://mirai.senkuro.net/cards/characters/52663675605021431/d178177a7c3d0b61ee7b164d2b9c488d178a46c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tlisbam-claude-dian-bister-f': {
    	name: 'Ютия Блудиа',
      img:  'https://mirai.senkuro.net/cards/characters/211368776854160903/236e82a7e3cecf7e17b321bfbf659353908ba4f7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tbnw-ha-ru-f': {
    	name: 'О Кан У',
      img:  'https://mirai.senkuro.net/cards/characters/72620113135726102/5698d6ebab3eb0b267946e1afbf570b197e2e7a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ygstm-nadrika-f': {
    	name: 'Таня Дегуршафф',
      img:  'https://mirai.senkuro.net/cards/characters/55436691348820515/433807ddef1c4d543cf98ce1a0ddfef6295457b7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'l-yeonwoo-kim-d': {
    	name: 'Киётака Аянокоджи',
      img:  'https://mirai.senkuro.net/cards/characters/53314972817591898/b02ac84e5526db661ef96d8e62a441988e35fcd5.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'upd-maruzensky-f': {
    	name: 'Крул Цепеш',
      img:  'https://mirai.senkuro.net/cards/characters/46790528330649750/d6e94d4358912093d1168b5d5f041e751a2f5460.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-nekomata-okayu-9tif-f': {
    	name: 'Резе',
      img:  'https://mirai.senkuro.net/cards/characters/46792334632833174/30aec93579edd00206f075678bd584251df9ff73.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'gi-barbara-d': {
    	name: 'Хитори Гото',
      img:  'https://mirai.senkuro.net/cards/characters/55436693270598179/a5ba98c8c139948d53c47c8b35289cbd150beac7.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-bismarck-d': {
    	name: 'Юмэко Джабами',
      img:  'https://mirai.senkuro.net/cards/characters/46790780425097366/10fa1d252f14418a1c18545001abb9e72828a255.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'vs-tae-ho-lee-c': {
    	name: 'Роберт Эдвард О. Спидвагон',
      img:  'https://mirai.senkuro.net/cards/characters/52660752946885367/7a3cceed55f80606da57cb1f4d9e1067642858c4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dg-sitri-f': {
    	name: 'Лэйн Ивакура',
      img:  'https://mirai.senkuro.net/cards/characters/55436687587775011/e779606ba9724df29337e75906d75d4402d6f399.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tb-sae-hie-f': {
    	name: 'Пэк Сахон',
      img:  'https://mirai.senkuro.net/cards/characters/241229685910947382/81f6519077b309d72ba69fb5231218d1711cf7e0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tgd-ira-choi-f': {
    	name: 'Ким Едам',
      img:  'https://mirai.senkuro.net/cards/characters/252391249468868097/ce567a3495343a76f230473b4831afdad9fd7d65.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'v-gawr-gura-f': {
    	name: 'Хан Ислат',
      img:  'https://mirai.senkuro.net/cards/characters/82559193709604374/fa650edb69f206318d0197dba44abcfb54dd4f13.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'mis-mino-han-f': {
    	name: 'Хан Су Ён',
      img:  'https://mirai.senkuro.net/cards/characters/52665221910688503/b071f4ba4b31d11ec8e0f00e9fb43d37011f4e1e.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ikaap-park-sihoo-f': {
    	name: 'Юрнет Сид',
      img:  'https://mirai.senkuro.net/cards/characters/82559198474333718/489ee7a1cca64b68b709180b45b7e91c7be2c633.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ar-yon-ran-seo-f': {
    	name: 'Ая Сямэймару',
      img:  'https://mirai.senkuro.net/cards/characters/54589345616632632/19693eeeeb497e3ee66d2347e6e1248890c1a387.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'sr-mihui-yang-f': {
    	name: 'Шикибу Мурасаки',
      img:  'https://mirai.senkuro.net/cards/characters/102883845497424482/72b6d146727d1502b648af89d640bc6ae3b52e09.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tog-vincente-f': {
    	name: 'Вира',
      img:  'https://mirai.senkuro.net/cards/characters/247576421898717794/496200dc40ca9750fa1897f1ff6769e99c7a1b00.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    
    // Осколки:
    'sna-terryl-rihan-c': {
    	name: 'Сваллоу',
      img:  'https://mirai.senkuro.net/cards/characters/200207253410694713/d809acf2a8f9e3971e11758500f2f73d37f55c99.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'myg-licia-shelman-d': {
    	name: 'Маганэ Чикуджоин',
      img:  'https://mirai.senkuro.net/cards/characters/55436691738366499/4bb71ebe101807830a3a8164ee4015c11676a436.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'lotnb-ha-seol-eun-a': {
    	name: 'Шираками Фубуки',
      img:  'https://mirai.senkuro.net/cards/characters/55436692835766819/d188a9bdfa4fea3447fb3242f98ac005545ec1d6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'egh-fjord-barrat-d': {
    	name: 'Макима',
      img:  'https://mirai.senkuro.net/cards/characters/46792326596546710/81c62ad7b695cff885b041b1e65bd6bde92cfb98.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'fc3-ba-ram-gi-c': {
    	name: 'Ким Докча',
      img:  'https://mirai.senkuro.net/cards/characters/52665221357040375/567d159cdd7057848b530815b8a95b9bb8035a88.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'smn-t-bone-d': {
    	name: 'Рёмен Сукуна',
      img:  'https://mirai.senkuro.net/cards/characters/46792054151336086/b00e50c2c4113566563d383444d6f95a4a7779b3.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'wb-min-woo-yoon-d': {
    	name: 'Зеро Ту',
      img:  'https://mirai.senkuro.net/cards/characters/46791893375275158/c1b74963b1d6904147f1d297b464b8354c98a9ff.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'al-taihou-d': {
    	name: 'Велкист',
      img:  'https://mirai.senkuro.net/cards/characters/238765471577425455/8e23efbe190eb9fb881f9b41847348cbaab840dd.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'ych-joshua-sanders-d': {
    	name: 'Легин',
      img:  'https://mirai.senkuro.net/cards/characters/254130708455507510/6df0d047b8afb17bff16a4905baa0b541decd8a6.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'tfvotda-asen-adel-b': {
    	name: 'Аквамарин Хосино',
      img:  'https://mirai.senkuro.net/cards/characters/55436692864537123/8c55ba7afa449a94c839a79976f41dc701dbb4a0.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'irywitlym-elisa-di-lapelsia-d': {
    	name: 'Алукард',
      img:  'https://mirai.senkuro.net/cards/characters/52660272984290039/b521a02451686e66906243b23d078e453793bfb4.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
    'dmhjbg-chungwoo-ryu-d': {
    	name: 'Рокси Мигурдия',
      img:  'https://mirai.senkuro.net/cards/characters/55436690542268963/5c78bfa94c4d49eff85c5db7483382bca56dbbdf.webp',
      repurl: 'https://senkuro.me/users/@192400650171074054',
    },
  });
})();
