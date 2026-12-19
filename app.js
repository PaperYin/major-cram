(() => {
  'use strict'

  const DATA = window.WENGU_DATA
  const STORAGE_KEY = 'wengu_major_cram_v1'
  const GAP_FORGET = 3

  const md = window.markdownit({ html: false, linkify: false, breaks: false })
  md.renderer.rules.table_open = () => '<div class="表格滚动"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'

  const KATEX_OPTS = {
    delimiters: [
      { left: '$$', right: '$$', display: true },
      { left: '$', right: '$', display: false },
    ],
    throwOnError: false,
  }

  function renderMd(el, text) {
    el.innerHTML = md.render(String(text ?? ''))
    if (typeof window.renderMathInElement === 'function') {
      window.renderMathInElement(el, KATEX_OPTS)
    }
  }

  function splitAnswer(raw) {
    const text = String(raw ?? '')
    const sep = '\n\n---\n\n'
    const pos = text.lastIndexOf(`${sep}**所属章节：`)
    const ansArea = pos < 0 ? text : text.slice(0, pos)
    const meta = pos < 0 ? '' : text.slice(pos + sep.length)

    const symSep = '\n\n#### 符号说明\n\n'
    const symPos = ansArea.lastIndexOf(symSep)
    const body = symPos < 0 ? ansArea : ansArea.slice(0, symPos)
    const symbols = symPos < 0 ? '' : ansArea.slice(symPos + symSep.length)

    const tags = []
    const tier = meta.match(/卡片编号：[^\n]*；\*\*(必备|补充)\*\*/)?.[1]
    if (tier) tags.push({ text: tier, primary: tier === '必备' })
    const freq = meta.match(/真题直接考查(\d+)次/)
    if (freq) tags.push({ text: `真题${freq[1]}次` })
    for (const [full, short] of [['背诵文档', '背诵'], ['重点笔记', '笔记']]) {
      const m = meta.match(new RegExp(`${full}：\\*\\*(有|部分|无)\\*\\*`))?.[1]
      if (m) tags.push({ text: `${short}：${m}` })
    }
    return { body, symbols, tags, meta }
  }

  const cardById = new Map(DATA.cards.map(c => [c.id, c]))

  function buildScopes() {
    const ch1to8Essential = DATA.cards.filter(c => c.essential && !c.deck.includes('09 公式与推导'))
    const formulaCards = DATA.cards.filter(c => c.deck.includes('09 公式与推导'))
    const allEssential = DATA.cards.filter(c => c.essential)

    const list = [
      { id: 'cram', label: '冲刺轮回（1-8章必备）', desc: '续刷电脑进度', getIds: () => DATA.initialCram.cardIds.slice() },
      { id: 'mistakes', label: '错题专项轮回', desc: '本轮错题 + 历史错题', getIds: (st) => {
        const set = new Set([...(st.sessions.cram?.mistakeIds ?? DATA.initialCram.mistakeIds), ...DATA.weakIds])
        return ch1to8Essential.filter(c => set.has(c.id)).map(c => c.id)
      }},
      { id: 'formula', label: '09 公式与推导', desc: '第6-8章硬公式专项', getIds: () => formulaCards.map(c => c.id) },
      { id: 'all-essential', label: '全科必备（含09公式）', desc: '1-9章全部必备卡', getIds: () => allEssential.map(c => c.id) },
    ]
    for (const ch of DATA.chapters) {
      if (ch.deck.includes('09 公式与推导')) continue
      const chCards = DATA.cards.filter(c => c.deck === ch.deck)
      const essCards = chCards.filter(c => c.essential)
      list.push({
        id: `ch:${ch.deck}`,
        label: ch.label.replace(/^\d+\s*/, ''),
        desc: `必备 ${essCards.length} / 共 ${chCards.length} 张`,
        isChapter: true,
        getIds: () => (essCards.length > 0 ? essCards : chCards).map(c => c.id),
      })
    }
    return list
  }

  const SCOPES = buildScopes()
  const scopeById = new Map(SCOPES.map(s => [s.id, s]))

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && parsed.sessions) {
          for (const sess of Object.values(parsed.sessions)) {
            if (!sess || !Array.isArray(sess.cardIds)) continue
            sess.cardIds = sess.cardIds.filter(id => cardById.has(id))
            sess.completedIds = (sess.completedIds || []).filter(id => cardById.has(id))
            sess.mistakeIds = (sess.mistakeIds || []).filter(id => cardById.has(id))
            if (sess.pending) {
              for (const id of Object.keys(sess.pending)) {
                if (!cardById.has(id)) delete sess.pending[id]
              }
            }
          }
          if (parsed.sessions.cram && Array.isArray(parsed.sessions.cram.cardIds)) {
            const have = new Set(parsed.sessions.cram.cardIds)
            for (const id of DATA.initialCram.cardIds) {
              if (!have.has(id) && cardById.has(id)) parsed.sessions.cram.cardIds.push(id)
            }
          }
          return parsed
        }
      }
    } catch {}
    return {
      currentScope: 'cram',
      sessions: {
        cram: {
          cardIds: DATA.initialCram.cardIds.slice(),
          completedIds: DATA.initialCram.completedIds.slice(),
          mistakeIds: DATA.initialCram.mistakeIds.slice(),
          pending: structuredClone(DATA.initialCram.pending),
          ratings: { ...DATA.initialCram.ratings },
          updatedAt: DATA.initialCram.updatedAt,
        },
      },
    }
  }

  let state = loadState()
  let currentIndex = -1
  let revealed = false

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {}
  }

  function ensureSession(scopeId) {
    const scope = scopeById.get(scopeId) ?? SCOPES[0]
    if (!state.sessions[scope.id]) {
      const ids = scope.getIds(state).filter(id => cardById.has(id))
      state.sessions[scope.id] = {
        cardIds: ids,
        completedIds: [],
        mistakeIds: [],
        pending: {},
        ratings: { 1: 0, 2: 0, 3: 0, 4: 0 },
        updatedAt: new Date().toISOString(),
      }
      saveState()
    }
    return state.sessions[scope.id]
  }

  function getSession() {
    return ensureSession(state.currentScope)
  }

  function getFastState(scopeId = state.currentScope) {
    state.fastState = state.fastState || {}
    if (!state.fastState[scopeId]) {
      state.fastState[scopeId] = { index: 0, seenIds: [] }
    }
    const fs = state.fastState[scopeId]
    const sess = ensureSession(scopeId)
    const valid = new Set(sess.cardIds)
    fs.seenIds = (fs.seenIds || []).filter(id => valid.has(id))
    if (!Number.isInteger(fs.index) || fs.index < 0) fs.index = 0
    if (fs.index >= sess.cardIds.length) fs.index = Math.max(0, sess.cardIds.length - 1)
    return fs
  }

  function markFastSeen(idx) {
    const sess = getSession()
    if (idx < 0 || idx >= sess.cardIds.length) return
    const fs = getFastState()
    fs.index = idx
    const id = sess.cardIds[idx]
    if (!fs.seenIds.includes(id)) fs.seenIds.push(id)
    saveState()
  }

  function nextDueIndex(sess) {
    const completed = new Set(sess.completedIds)
    const pending = sess.pending || {}
    const todo = []
    for (let i = 0; i < sess.cardIds.length; i++) {
      const id = sess.cardIds[i]
      if (!completed.has(id) || pending[id]) todo.push(i)
    }
    if (todo.length === 0) return -1
    // 1. Due pending card (gap === 0)
    const duePending = todo.find(i => pending[sess.cardIds[i]]?.gap === 0)
    if (duePending !== undefined) return duePending
    // 2. First normal unreviewed card
    const normal = todo.find(i => !pending[sess.cardIds[i]])
    if (normal !== undefined) return normal
    // 3. Tail: smallest gap pending card
    todo.sort((a, b) => (pending[sess.cardIds[a]]?.gap ?? 99) - (pending[sess.cardIds[b]]?.gap ?? 99))
    return todo[0]
  }

  function isGradable(sess, idx) {
    if (idx < 0 || idx >= sess.cardIds.length) return false
    const id = sess.cardIds[idx]
    const completed = new Set(sess.completedIds)
    const p = sess.pending?.[id]
    if (completed.has(id) && !p) return false
    return !p || p.gap === 0 || nextDueIndex(sess) === idx
  }

  function rateCurrent(rating) {
    const sess = getSession()
    if (currentIndex < 0 || currentIndex >= sess.cardIds.length) return
    const id = sess.cardIds[currentIndex]
    const gradable = isGradable(sess, currentIndex)
    const overwrite = !gradable

    sess.pending = sess.pending || {}
    const completed = new Set(sess.completedIds)
    const mistakes = new Set(sess.mistakeIds)

    if (!overwrite) {
      for (const [otherId, item] of Object.entries(sess.pending)) {
        if (otherId !== id) item.gap = Math.max(0, item.gap - 1)
      }
    }

    if (rating <= 2) {
      mistakes.add(id)
      completed.delete(id)
      sess.pending[id] = { correct: 0, gap: GAP_FORGET, required: 1, started: new Date().toISOString() }
    } else {
      delete sess.pending[id]
      completed.add(id)
      if (overwrite) mistakes.delete(id)
    }

    sess.completedIds = [...completed]
    sess.mistakeIds = [...mistakes]
    sess.ratings[rating] = (sess.ratings[rating] ?? 0) + 1
    sess.updatedAt = new Date().toISOString()
    saveState()

    if (overwrite) {
      showToast(rating <= 2 ? '已改判为待巩固（隔3张再考）' : '已改判为通过')
    }
    revealed = false
    currentIndex = nextDueIndex(sess)
    render()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function showToast(msg) {
    const el = document.getElementById('toast')
    el.textContent = msg
    el.classList.add('show')
    clearTimeout(showToast._t)
    showToast._t = setTimeout(() => el.classList.remove('show'), 1800)
  }

  function shortDeck(deck) {
    const m = String(deck ?? '').match(/专业课\/\d+\s*(.+)/)
    if (!m) return deck
    return m[1].split(' ')[0]
  }

  function render() {
    const scope = scopeById.get(state.currentScope) ?? SCOPES[0]
    const sess = getSession()
    const total = sess.cardIds.length
    const completedSet = new Set(sess.completedIds)
    const pendingMap = sess.pending || {}
    const doneCount = sess.cardIds.filter(id => completedSet.has(id) && !pendingMap[id]).length
    const pendingCount = Object.keys(pendingMap).filter(id => sess.cardIds.includes(id)).length
    const mistakeCount = sess.mistakeIds.filter(id => sess.cardIds.includes(id)).length

    document.getElementById('scopeLabel').textContent = scope.label
    if (state.fastMode) {
      const fs = getFastState()
      if (currentIndex < 0 || currentIndex >= total) currentIndex = fs.index
      if (total > 0) {
        const curId = sess.cardIds[currentIndex]
        if (!fs.seenIds.includes(curId)) {
          fs.seenIds.push(curId)
          fs.index = currentIndex
          saveState()
        } else if (fs.index !== currentIndex) {
          fs.index = currentIndex
          saveState()
        }
      }
      const seenCount = fs.seenIds.length
      const badges = document.querySelector('.stat-badges')
      if (badges) {
        badges.innerHTML = `<span class="badge-dot"><i class="dot" style="background:var(--accent)"></i>速刷已看 <strong>${seenCount}</strong>/${total}</span><span class="badge-dot">未看 <strong>${Math.max(0, total - seenCount)}</strong></span>`
      }
      const fill = document.getElementById('progressFill')
      fill.style.background = 'var(--accent)'
      fill.style.width = total > 0 ? `${Math.round((seenCount / total) * 100)}%` : '0%'
    } else {
      const badges = document.querySelector('.stat-badges')
      if (badges) {
        badges.innerHTML = `<span class="badge-dot"><i class="dot green"></i>已过 <strong id="doneCount">${doneCount}</strong>/<span id="totalCount">${total}</span></span><span class="badge-dot"><i class="dot orange"></i>待巩固 <strong id="pendingCount">${pendingCount}</strong></span><span class="badge-dot"><i class="dot red"></i>本轮错 <strong id="mistakeCount">${mistakeCount}</strong></span>`
      }
      const fill = document.getElementById('progressFill')
      fill.style.background = 'var(--green)'
      fill.style.width = total > 0 ? `${Math.round((doneCount / total) * 100)}%` : '0%'
    }

    if (!state.fastMode && currentIndex >= total) currentIndex = nextDueIndex(sess)
    const fastBtn = document.getElementById('fastBtn')
    if (fastBtn) {
      fastBtn.classList.toggle('active', Boolean(state.fastMode))
      fastBtn.textContent = state.fastMode ? '速刷中' : '速刷'
    }
    document.getElementById('gridBtn').textContent = currentIndex >= 0 ? `第 ${currentIndex + 1}/${total} 题` : `已完成 ${doneCount}/${total}`

    const main = document.getElementById('main')
    const dock = document.getElementById('dock')
    const dockInner = document.getElementById('dockInner')

    if (total === 0) {
      main.innerHTML = `<div class="card done-card"><h2>当前范围没有卡片</h2><p>可以点击左上角切换其他范围。</p></div>`
      dock.style.display = 'none'
      return
    }

    if (currentIndex < 0) {
      dock.style.display = 'none'
      main.innerHTML = `
        <div class="card done-card">
          <h2>🎉 本轮已全部刷完！</h2>
          <p>共完成 <strong>${total}</strong> 张卡，本轮曾错 <strong>${mistakeCount}</strong> 张。</p>
          <div class="done-actions">
            ${mistakeCount > 0 ? `<button id="goMistakesBtn" class="primary-btn" type="button">只刷本轮 ${mistakeCount} 张错题</button>` : ''}
            <button id="restartDoneBtn" class="secondary-btn" type="button">重开这一轮</button>
            <button id="openScopeDoneBtn" class="secondary-btn" type="button">切换范围</button>
          </div>
        </div>
      `
      document.getElementById('restartDoneBtn')?.addEventListener('click', resetCurrentScope)
      document.getElementById('openScopeDoneBtn')?.addEventListener('click', () => openModal('scopeModal'))
      document.getElementById('goMistakesBtn')?.addEventListener('click', () => {
        const ids = sess.cardIds.filter(id => sess.mistakeIds.includes(id))
        state.sessions.mistakes = {
          cardIds: ids,
          completedIds: [],
          mistakeIds: [],
          pending: {},
          ratings: { 1: 0, 2: 0, 3: 0, 4: 0 },
          updatedAt: new Date().toISOString(),
        }
        state.currentScope = 'mistakes'
        saveState()
        currentIndex = nextDueIndex(state.sessions.mistakes)
        revealed = false
        render()
      })
      return
    }

    dock.style.display = 'block'
    const id = sess.cardIds[currentIndex]
    const card = cardById.get(id)
    const p = pendingMap[id]
    const isDone = completedSet.has(id) && !p
    const gradable = isGradable(sess, currentIndex)

    let chipHtml = `<span class="status-chip new">待作答</span>`
    if (state.fastMode) {
      chipHtml = `<span class="status-chip" style="background:var(--blue-bg);color:var(--blue)">速刷 · 已看 ${getFastState().seenIds.length}/${total}</span>`
    } else if (p) {
      chipHtml = p.gap === 0
        ? `<span class="status-chip pending">到点巩固</span>`
        : `<span class="status-chip pending">待巩固 · 还差 ${p.gap} 张</span>`
    } else if (isDone) {
      chipHtml = `<span class="status-chip done">本轮已过</span>`
    }

    const showAnswer = Boolean(state.fastMode) || revealed
    main.innerHTML = `
      <article class="card">
        <div class="card-meta-bar">
          <span class="chapter-tag">专业课 · ${shortDeck(card.deck)} · #${currentIndex + 1}</span>
          ${chipHtml}
        </div>
        <div id="promptBox" class="prompt-box"></div>
        ${!showAnswer ? `<div id="revealHint" class="reveal-hint">先在心里回忆一遍，点这里或下方按钮看答案</div>` : `
          <div class="answer-section">
            <div id="answerBody" class="answer-body"></div>
            <div id="tagsRow" class="tags-row"></div>
            <div id="foldsWrap"></div>
          </div>
        `}
      </article>
      <div class="card-nav-row">
        <button id="prevBtn" class="nav-mini" type="button" ${currentIndex <= 0 ? 'disabled' : ''}>← 上一题</button>
        <button id="jumpNextBtn" class="nav-mini" type="button">回到待做题</button>
        <button id="nextBtn" class="nav-mini" type="button" ${currentIndex >= total - 1 ? 'disabled' : ''}>下一题 →</button>
      </div>
    `

    renderMd(document.getElementById('promptBox'), card.prompt)

    if (!showAnswer) {
      document.getElementById('revealHint').addEventListener('click', () => {
        revealed = true
        render()
      })
      dockInner.innerHTML = `<button id="revealBtn" class="big-reveal-btn" type="button">显示答案</button>`
      document.getElementById('revealBtn').addEventListener('click', () => {
        revealed = true
        render()
      })
    } else {
      const { body, symbols, tags, meta } = splitAnswer(card.answer)
      renderMd(document.getElementById('answerBody'), body)

      const tagsRow = document.getElementById('tagsRow')
      tagsRow.innerHTML = tags.map(t => `<span class="tag-chip ${t.primary ? 'primary' : ''}">${t.text}</span>`).join('')

      const foldsWrap = document.getElementById('foldsWrap')
      if (symbols) {
        const d = document.createElement('details')
        d.className = 'fold-box'
        d.innerHTML = `<summary>符号说明与读音</summary><div class="fold-content"></div>`
        renderMd(d.querySelector('.fold-content'), symbols)
        foldsWrap.appendChild(d)
      }
      if (meta) {
        const d = document.createElement('details')
        d.className = 'fold-box'
        d.innerHTML = `<summary>出处与备注</summary><div class="fold-content"></div>`
        renderMd(d.querySelector('.fold-content'), meta)
        foldsWrap.appendChild(d)
      }

      if (state.fastMode) {
        dockInner.innerHTML = `
          <div class="dock-note">速刷进度独立保存 · 已看 ${getFastState().seenIds.length}/${total} 张</div>
          <div class="fast-nav-grid">
            <button id="fastPrevBtn" class="fast-btn" type="button" ${currentIndex <= 0 ? 'disabled' : ''}>← 上一张</button>
            <button id="fastNextBtn" class="fast-btn primary" type="button" ${currentIndex >= total - 1 ? 'disabled' : ''}>${currentIndex >= total - 1 ? '已刷完最后一题' : '下一张 →'}</button>
          </div>
        `
        document.getElementById('fastPrevBtn')?.addEventListener('click', () => {
          if (currentIndex > 0) {
            currentIndex--
            markFastSeen(currentIndex)
            render()
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }
        })
        document.getElementById('fastNextBtn')?.addEventListener('click', () => {
          if (currentIndex < total - 1) {
            currentIndex++
            markFastSeen(currentIndex)
            render()
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }
        })
      } else {
        dockInner.innerHTML = `
          ${!gradable ? `<div class="dock-note">回看模式：点击下方可重新改判</div>` : ''}
          <div class="rate-grid">
            <button class="rate-btn r1" data-rate="1" type="button">忘了<small>隔3张再考</small></button>
            <button class="rate-btn r2" data-rate="2" type="button">模糊<small>隔3张再考</small></button>
            <button class="rate-btn r3" data-rate="3" type="button">答对<small>本轮通过</small></button>
            <button class="rate-btn r4" data-rate="4" type="button">很熟<small>直接秒过</small></button>
          </div>
        `
        dockInner.querySelectorAll('[data-rate]').forEach(btn => {
          btn.addEventListener('click', () => rateCurrent(Number(btn.dataset.rate)))
        })
      }
    }

    document.getElementById('prevBtn')?.addEventListener('click', () => {
      if (currentIndex > 0) { currentIndex--; revealed = false; render() }
    })
    document.getElementById('nextBtn')?.addEventListener('click', () => {
      if (currentIndex < total - 1) { currentIndex++; revealed = false; render() }
    })
    document.getElementById('jumpNextBtn')?.addEventListener('click', () => {
      currentIndex = nextDueIndex(sess)
      revealed = false
      render()
    })
  }

  function openModal(id) {
    if (id === 'scopeModal') renderScopeModal()
    if (id === 'gridModal') renderGridModal()
    document.getElementById(id).classList.add('open')
  }
  function closeModal(id) {
    document.getElementById(id).classList.remove('open')
  }

  function renderScopeModal() {
    const wrap = document.getElementById('scopeList')
    wrap.innerHTML = ''
    let addedChapterHeader = false
    for (const sc of SCOPES) {
      if (sc.isChapter && !addedChapterHeader) {
        addedChapterHeader = true
        const h = document.createElement('div')
        h.className = 'sheet-section-title'
        h.textContent = '按章节单刷（必备）'
        wrap.appendChild(h)
      }
      const sess = state.sessions[sc.id]
      let progressText = sc.desc
      if (state.fastMode && state.fastState?.[sc.id]) {
        const totalInSc = sess ? sess.cardIds.length : sc.getIds(state).length
        progressText = `速刷 ${state.fastState[sc.id].seenIds.length}/${totalInSc}`
      } else if (sess) {
        progressText = `${sess.completedIds.filter(id => !sess.pending?.[id]).length}/${sess.cardIds.length}`
      }
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `scope-item ${state.currentScope === sc.id ? 'active' : ''}`
      btn.innerHTML = `<span>${sc.label}</span><small>${progressText}</small>`
      btn.addEventListener('click', () => {
        state.currentScope = sc.id
        const nextSess = ensureSession(sc.id)
        saveState()
        currentIndex = state.fastMode ? getFastState(sc.id).index : nextDueIndex(nextSess)
        revealed = false
        closeModal('scopeModal')
        render()
      })
      wrap.appendChild(btn)
    }
  }

  function renderGridModal() {
    const sess = getSession()
    const completed = new Set(sess.completedIds)
    const pending = sess.pending || {}
    const fastSeen = new Set(state.fastMode ? getFastState().seenIds : [])
    const wrap = document.getElementById('gridNums')
    wrap.innerHTML = ''
    sess.cardIds.forEach((id, idx) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      let cls = 'num-cell'
      if (state.fastMode) {
        if (fastSeen.has(id)) cls += ' blue'
      } else {
        if (completed.has(id) && !pending[id]) cls += ' green'
        else if (pending[id]) cls += ' yellow'
      }
      if (idx === currentIndex) cls += ' current'
      btn.className = cls
      btn.textContent = idx + 1
      btn.addEventListener('click', () => {
        currentIndex = idx
        if (state.fastMode) markFastSeen(idx)
        revealed = false
        closeModal('gridModal')
        render()
      })
      wrap.appendChild(btn)
    })
  }

  function resetCurrentScope() {
    if (state.fastMode) {
      if (!confirm('只清空当前范围的「速刷进度」（不影响正常轮回进度），从第 1 张重新开始吗？')) return
      state.fastState = state.fastState || {}
      state.fastState[state.currentScope] = { index: 0, seenIds: [] }
      saveState()
      currentIndex = 0
      closeModal('menuModal')
      render()
      showToast('已重置速刷进度')
      return
    }
    if (!confirm('确定清空当前范围的进度，从第 1 张重新开始吗？')) return
    delete state.sessions[state.currentScope]
    const sess = ensureSession(state.currentScope)
    saveState()
    currentIndex = nextDueIndex(sess)
    revealed = false
    closeModal('menuModal')
    render()
    showToast('已重开当前这一轮')
  }

  // Wire buttons
  document.getElementById('fastBtn').addEventListener('click', () => {
    state.fastMode = !state.fastMode
    saveState()
    if (state.fastMode) {
      currentIndex = getFastState().index
      showToast('已进入速刷模式（进度与轮回独立分开）')
    } else {
      currentIndex = nextDueIndex(getSession())
      revealed = false
      showToast('已切回轮回背诵模式')
    }
    render()
  })
  document.getElementById('scopeBtn').addEventListener('click', () => openModal('scopeModal'))
  document.getElementById('gridBtn').addEventListener('click', () => openModal('gridModal'))
  document.getElementById('menuBtn').addEventListener('click', () => openModal('menuModal'))
  document.getElementById('resetScopeBtn').addEventListener('click', resetCurrentScope)

  document.getElementById('exportBtn').addEventListener('click', async () => {
    const txt = JSON.stringify(state)
    try {
      await navigator.clipboard.writeText(txt)
      showToast('进度已复制到剪贴板')
    } catch {
      prompt('复制下面这段进度备份：', txt)
    }
  })

  document.getElementById('importBtn').addEventListener('click', () => {
    const raw = prompt('粘贴之前复制的进度备份 JSON：')
    if (!raw) return
    try {
      const parsed = JSON.parse(raw)
      if (!parsed || !parsed.sessions) throw new Error('invalid')
      state = parsed
      saveState()
      currentIndex = nextDueIndex(getSession())
      revealed = false
      closeModal('menuModal')
      render()
      showToast('进度已恢复')
    } catch {
      showToast('格式不对，未覆盖当前进度')
    }
  })

  document.querySelectorAll('.modal-backdrop').forEach(bg => {
    bg.addEventListener('click', e => {
      if (e.target === bg) bg.classList.remove('open')
    })
  })
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close))
  })

  // Keyboard shortcuts for iPad / desktop
  window.addEventListener('keydown', e => {
    if (document.querySelector('.modal-backdrop.open')) return
    if (state.fastMode) {
      const total = getSession().cardIds.length
      if ((e.key === 'ArrowRight' || e.code === 'Space') && currentIndex < total - 1) {
        e.preventDefault()
        currentIndex++
        render()
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault()
        currentIndex--
        render()
      }
      return
    }
    if (e.code === 'Space' && !revealed) {
      e.preventDefault()
      revealed = true
      render()
    } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
      rateCurrent(Number(e.key))
    }
  })

  // Register Service Worker for full offline use
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then(() => {
      document.getElementById('offlineStatus').textContent = '✓ 可离线'
    }).catch(() => {})
  }

  // Boot
  currentIndex = state.fastMode ? getFastState().index : nextDueIndex(getSession())
  render()
})()
