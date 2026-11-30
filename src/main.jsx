import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { campus, categories, crowdLabel, days, formatDistance, hours, initialState, loadState, newVisitId, predict, ratingLabels, recommend, requestLocation, restaurantForRecord, restaurants, seoulDate, storageKey, straightDistance, summarize, tomorrow, weekday } from './model'
import CampusMap from './CampusMap'
import './style.css'

const won = value => value.toLocaleString('ko-KR') + '원'
const niceDate = date => date.slice(5).replace('-', '.') + ' (' + days[weekday(date)] + ')'
const menus = ['지도', '마이픽', '내 기록']
const reasons = ['가격', '거리', '대기시간', '메뉴', '기타']
const waitText = wait => wait == null ? '대기시간 정보 확인 필요' : wait + '분'
const predictionText = wait => wait == null ? waitText(wait) : '예측 ' + waitText(wait)
const demoMode = import.meta.env.DEV || new URLSearchParams(window.location.search).get('demo') === '1'
const recordReminder = '픽하고 30분이 지나면 앱을 보고 있을 때 기록 창이 열려요. 앱을 닫았다면 다시 열 때 표시돼요.'
const noMatches = '조건에 맞는 식당이 없어요. 최소 예산을 낮추거나 최대 예산과 허용 대기를 늘려 보세요. 선호 메뉴를 전체로 바꿀 수도 있어요.'
const mappedCount = restaurants.filter(restaurant => restaurant.position).length

async function visitThumbnail(file) {
  const image = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 320 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.8)
  } finally {
    image.close()
  }
}

function App() {
  const [today, setToday] = useState(() => seoulDate(Date.now()))
  const [demoDate, setDemoDate] = useState(null)
  const [state, setState] = useState(() => ({
    ...loadState(),
    filters: initialState().filters,
  }))
  const [view, setView] = useState('지도')
  const [detail, setDetail] = useState(null)
  const detailReturn = useRef(null)
  const restoreDetailReturn = useRef(false)
  const [mapSelection, setMapSelection] = useState(null)
  const [mapCenterRevision, setMapCenterRevision] = useState(0)
  const [draft, setDraft] = useState(state.filters)
  const [priceError, setPriceError] = useState('')
  const [active, setActive] = useState(null)
  const [notice, setNotice] = useState('')
  const [storageError, setStorageError] = useState(false)
  const [location, setLocation] = useState(null)
  const [locating, setLocating] = useState(false)
  const [locationError, setLocationError] = useState('')
  const { visits, pending, filters } = state
  const date = demoDate ?? today
  const distanceOrigin = location ? '내 위치' : '국립한밭대학교 유성덕명캠퍼스'
  const dining = restaurants.map(restaurant => ({
    ...predict(restaurant, date, visits),
    meters: straightDistance(location ?? campus, restaurant.position),
  }))
  const { matches, picks } = recommend(dining, filters)
  const filterSummary = [
    [
      filters.minBudget !== '' && won(Number(filters.minBudget)) + ' 이상',
      filters.budget !== '' && won(Number(filters.budget)) + ' 이하',
    ].filter(Boolean).join(' ~ ') || '예산 제한 없음',
    filters.maxWait === '' ? '대기시간 제한 없음' : '대기 ' + filters.maxWait + '분 이내',
    '메뉴 ' + filters.category,
  ].join(' · ')
  const current = dining.find(restaurant => restaurant.id === detail)
  const selectedOnMap = matches.find(restaurant => restaurant.id === mapSelection) ??
    dining.find(restaurant => restaurant.id === mapSelection)

  useEffect(() => {
    let timer
    function refreshDate() {
      clearTimeout(timer)
      const now = Date.now()
      const date = seoulDate(now)
      setToday(date)
      const midnight = Date.parse(tomorrow(date) + 'T00:00:00+09:00')
      timer = setTimeout(refreshDate, Math.min(midnight - now, 60_000))
    }
    refreshDate()
    document.addEventListener('visibilitychange', refreshDate)
    window.addEventListener('focus', refreshDate)
    window.addEventListener('pageshow', refreshDate)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refreshDate)
      window.removeEventListener('focus', refreshDate)
      window.removeEventListener('pageshow', refreshDate)
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }, [state])

  useEffect(() => {
    if (active || !pending.length) return
    const next = [...pending].sort((a, b) => a.due - b.due)[0]
    const openDueRecord = () => {
      if (!document.hidden && next.due <= Date.now()) setActive(next)
    }
    const timer = setTimeout(openDueRecord, Math.max(0, next.due - Date.now()))
    document.addEventListener('visibilitychange', openDueRecord)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', openDueRecord)
    }
  }, [active, pending])

  useLayoutEffect(() => {
    if (detail || !restoreDetailReturn.current) return
    restoreDetailReturn.current = false
    const { scroll, trigger } = detailReturn.current
    trigger?.focus({ preventScroll: true })
    window.scrollTo(0, scroll)
  }, [detail])

  function navigate(next) {
    setView(next)
    setDetail(null)
    setMapSelection(null)
    setNotice('')
    window.scrollTo(0, 0)
  }

  function openDetail(id, trigger) {
    detailReturn.current = { scroll: window.scrollY, trigger }
    setDetail(id)
    window.scrollTo(0, 0)
  }

  function closeDetail() {
    restoreDetailReturn.current = true
    setDetail(null)
  }

  function findNearby() {
    setLocating(true)
    setLocationError('')
    const usePosition = position => {
      setLocation(position)
      setLocating(false)
    }
    const useCampus = message => {
      centerOnCampus()
      setLocationError(message)
      setLocating(false)
    }
    try {
      requestLocation(navigator.geolocation, usePosition, useCampus)
    } catch {
      useCampus('현재 위치를 사용할 수 없어요. 브라우저의 위치 권한을 확인해 주세요.')
    }
  }

  function centerOnCampus() {
    setLocation(null)
    setLocationError('')
    setMapSelection(null)
    setMapCenterRevision(previous => previous + 1)
  }

  function pick(restaurant) {
    if (pending.some(item => item.restaurantId === restaurant.id && item.date === date)) {
      navigate('내 기록')
      return
    }
    const item = { id: newVisitId(), restaurantId: restaurant.id, date, predicted: restaurant.wait, due: Date.now() + 30 * 60 * 1000 }
    if (!commitState({ ...state, pending: [...pending, item] })) {
      setNotice('픽을 저장하지 못했어요. 브라우저 저장 공간을 확인한 뒤 다시 시도해 주세요.')
      return
    }
    navigate('내 기록')
    setNotice('식당을 골랐어요!')
  }

  function applyFilters(event) {
    event.preventDefault()
    if (draft.minBudget !== '' && draft.budget !== '' && Number(draft.minBudget) > Number(draft.budget)) {
      setPriceError('최소 예산은 최대 예산보다 클 수 없어요.')
      return
    }
    setPriceError('')
    setState(previous => ({ ...previous, filters: draft }))
  }

  function save(item, actual, rating, reason, photo) {
    if (visits.some(visit => visit.id === item.id)) return true
    const restaurant = restaurantForRecord(item.restaurantId)
    const { id, date, predicted, restaurantId } = item
    const visit = { id, date, predicted, restaurantId, name: restaurant.name, category: restaurant.category, actual, rating, reason, ...(photo && { photo }) }
    const next = {
      ...state,
      visits: [...visits, visit],
      pending: pending.filter(entry => entry.id !== id),
    }
    if (!commitState(next)) return false
    setActive(null)
    navigate('내 기록')
    setNotice(Number.isFinite(predicted) && actual - predicted >= 5 ? '기록을 저장했어요. 이 식당의 예측 대기시간에 10분을 더했어요.' : '방문 기록을 저장했어요.')
    return true
  }

  function commitState(next) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      return false
    }
    setState(next)
    return true
  }

  function reset() {
    if (!window.confirm('저장된 방문 기록과 설정을 모두 지울까요?')) return
    const fresh = initialState()
    setState(fresh)
    setDraft(fresh.filters)
    setDemoDate(null)
    setPriceError('')
    setActive(null)
    navigate('지도')
  }

  return <>
    <header className="site-header">
      <div className="header-inner">
        <button className="brand" onClick={() => navigate('지도')}><span className="brand-icon" aria-hidden="true">🍙</span><span>끼니픽<small>KKINI PICK</small></span></button>
        <nav aria-label="주 메뉴">{menus.map((label, index) => <button key={label} aria-current={view === label ? 'page' : undefined} onClick={() => navigate(label)}><span aria-hidden="true">{['🗺️', '💚', '📝'][index]}</span> {label}</button>)}</nav>
        <span className="date">{niceDate(today)} 점심</span>
      </div>
    </header>
    <main>
      {storageError && <p role="alert" className="notice">브라우저 저장 공간을 사용할 수 없어요. 새로고침하면 변경 내용이 사라질 수 있어요.</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {current && <Detail restaurant={current} date={date} visits={visits} location={location} distanceOrigin={distanceOrigin} recommendations={matches} onSelect={setDetail} onBack={closeDetail} onPick={() => pick(current)} />}
      {view === '지도' ? <div hidden={Boolean(current)}>
          <section className="intro">
            <div><p className="eyebrow">캠퍼스 점심 지도</p><h1>오늘 뭐 먹지<span>?</span></h1><p>예산과 시간에 딱 맞는 캠퍼스 근처 한 끼를 찾아봐요.</p></div>
            <div className="lunch" aria-hidden="true"><span>✦</span> 🍱 <span>✦</span></div>
          </section>
          <form className="panel filter" onSubmit={applyFilters}>
            <label>💰 최소 예산 <div className="input-unit"><input type="number" min="0" placeholder="제한 없음" value={draft.minBudget} onChange={event => { setPriceError(''); setDraft({ ...draft, minBudget: event.target.value }) }} /><span>원</span></div></label>
            <label>💰 최대 예산 <div className="input-unit"><input type="number" min="0" placeholder="제한 없음" value={draft.budget} onChange={event => { setPriceError(''); setDraft({ ...draft, budget: event.target.value }) }} /><span>원</span></div></label>
            <label>⏱ 허용 대기 <div className="input-unit"><input type="number" min="0" placeholder="제한 없음" value={draft.maxWait} onChange={event => setDraft({ ...draft, maxWait: event.target.value })} /><span>분</span></div></label>
            <label>🍴 선호 메뉴 <select value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value })}>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
            <button className="primary">조건 적용</button>
            {priceError && <p role="alert" className="notice filter-error">{priceError}</p>}
          </form>
          <div className="notice filter-summary" role="status" aria-atomic="true">
            <strong>조건에 맞는 추천 식당 {matches.length}곳</strong>
            <p>적용된 조건 · {filterSummary}</p>
            {matches.length === 0 && <p>{noMatches}</p>}
          </div>
          <div className="dashboard">
            <section className="panel map-card">
              <div className="section-title"><h2>캠퍼스 주변</h2><span className="badge">지도에 표시된 전체 식당 {mappedCount}곳</span></div>
              <p className="muted fine">거리 기준 · {distanceOrigin}</p>
              <div className="location-actions">
                <button className="primary" onClick={findNearby} disabled={locating}>
                  {locating ? '위치 확인 중…' : locationError ? '위치 다시 확인하기' : '내 위치로 주변 식당 찾기'}
                </button>
                {(location || locationError) && <button className="secondary" disabled={locating} onClick={centerOnCampus}>학교 기준으로 보기</button>}
              </div>
              {locationError && <p role="status" className="muted fine">{locationError}</p>}
              <CampusMap location={location} selectedId={mapSelection} onSelect={setMapSelection} onCenterCampus={centerOnCampus} centerRevision={mapCenterRevision} recommendations={matches} />
              {selectedOnMap && <SelectedRestaurant restaurant={selectedOnMap} useCurrentLocation={Boolean(location)}
                onClose={() => setMapSelection(null)} onDetails={event => openDetail(selectedOnMap.id, event.currentTarget)} />}
            </section>
            <section className="panel picks">
              <div className="section-title"><h2>오늘의 추천</h2><span className="badge">{matches.length}곳 중 {picks.length}곳 표시</span></div>
              {picks.length ? picks.map(restaurant => <RestaurantCard key={restaurant.id} restaurant={restaurant} onOpen={openDetail} />)
                : <p className="empty">{noMatches}</p>}
            </section>
          </div>
        </div> : <div hidden={Boolean(current)}>{view === '마이픽'
          ? <MyPick visits={visits} date={date} dining={dining} openDetail={openDetail} />
          : <Records date={date} visits={visits} pending={pending} dining={dining} onOpen={setActive} />}
        </div>}
      {demoMode && <footer><span>끼니픽 · 테스트 도구{demoDate && ' · ' + niceDate(demoDate)}</span><div><button className="secondary" onClick={() => { setDemoDate(previous => tomorrow(previous ?? today)); setNotice('테스트 날짜가 하루 바뀌었어요.') }}>다음 날로 이동</button><button className="quiet" onClick={reset}>처음부터 다시</button></div></footer>}
    </main>
    {active && <VisitForm key={active.id} item={active} onSave={save} onClose={() => {
      setState(previous => ({ ...previous, pending: previous.pending.map(item => item.id === active.id && item.due <= Date.now() ? { ...item, due: Date.now() + 5 * 60 * 1000 } : item) }))
      setActive(null)
    }} />}
  </>
}

function RestaurantCard({ restaurant, onOpen }) {
  const pricedMenu = (restaurant.matchingMenu ?? restaurant.menu).filter(([, price]) => Number.isFinite(price))
  const [menu, price, from] = pricedMenu.reduce((lowest, item) => !lowest || item[1] < lowest[1] ? item : lowest, null) ?? []
  return <button className="pick-row" onClick={event => onOpen(restaurant.id, event.currentTarget)}>
    <span className="food-icon" aria-hidden="true">{restaurant.icon}</span>
    <span className="pick-copy">
      <small>{restaurant.rank && restaurant.rank + '순위 · '}{restaurant.category}</small>
      <strong>{restaurant.name}</strong>
      <small>{menu ? menu + ' · ' : ''}{menuPrice(price, from)}</small>
      <small>{restaurant.position ? formatDistance(restaurant.meters) : '앱 내 위치 정보 확인 필요'}</small>
    </span>
    <span className={'wait ' + (restaurant.crowd ?? '')}>{restaurant.wait == null
      ? waitText(restaurant.wait) : `예시 ${waitText(restaurant.wait)} · ${restaurant.crowd}`}</span>
  </button>
}

function RestaurantLocation({ restaurant, distanceOrigin }) {
  return <p>{restaurant.category} · {restaurant.address}<br />{restaurant.position
    ? distanceOrigin + ' 기준 · ' + formatDistance(restaurant.meters)
    : '앱 내 위치 정보 확인 필요 · 외부 지도에서 검색할 수 있어요.'}</p>
}

function SelectedRestaurant({ restaurant, useCurrentLocation, onClose, onDetails }) {
  const [name, price, from] = (restaurant.matchingMenu ?? restaurant.menu)[0] ?? []
  const { latitude, longitude } = restaurant.position
  const destination = encodeURIComponent(latitude + ',' + longitude)
  return <section className="marker-detail" aria-label="선택한 식당" onKeyDown={event => {
    if (event.key === 'Escape') onClose()
  }}>
    <div className="section-title">
      <div><p className="muted fine">{restaurant.category}</p><h3>{restaurant.name}</h3></div>
      <button className="map-close" onClick={onClose} aria-label="선택한 식당 닫기">×</button>
    </div>
    <p>{name ?? '대표 메뉴 확인 필요'} · <strong>{menuPrice(price, from)}</strong></p>
    {restaurant.wait == null && <p className="muted fine">{waitText(restaurant.wait)}</p>}
    <p className="muted">{restaurant.address}</p>
    <p className="muted fine">{useCurrentLocation ? '내 위치' : '학교'} 기준 {formatDistance(restaurant.meters)}</p>
    <div className="location-actions">
      <a className="map-directions" href={'https://www.google.com/maps/dir/?api=1&travelmode=transit&destination=' + destination}
        target="_blank" rel="noreferrer" aria-label="대중교통 길찾기">길찾기</a>
      <button className="secondary" onClick={onDetails}>상세 보기</button>
    </div>
  </section>
}

function ExternalMapLink({ restaurant }) {
  return <a href={restaurant.mapUrl} target="_blank" rel="noreferrer">{restaurant.position ? '외부 지도에서 위치 보기' : '외부 지도에서 식당 검색'}</a>
}

function menuPrice(price, from) {
  return price == null ? '가격 정보 확인 필요' : won(price) + (from ? '부터' : '')
}

function RestaurantMenu({ restaurant }) {
  return restaurant.menu.length ? restaurant.menu.map(([name, price, from]) => <div className="line" key={name}><span>{name}</span><strong>{menuPrice(price, from)}</strong></div>)
    : <p className="muted">메뉴와 가격 정보 확인 필요</p>
}

function Detail({ restaurant, date, visits, location, distanceOrigin, recommendations, onSelect, onBack, onPick }) {
  const values = restaurant.wait == null ? [] : hours.map(hour => predict(restaurant, date, visits, hour).wait)
  const max = Math.max(1, ...values)
  return <>
    <button className="secondary back" onClick={onBack} aria-label="상세 닫기">× 닫기</button>
    <section className="panel content">
      <div className="detail-heading"><span className="food-icon">{restaurant.icon}</span><h1>{restaurant.name}</h1></div>
      <RestaurantLocation restaurant={restaurant} distanceOrigin={distanceOrigin} />
      <div className="location-actions">
        <ExternalMapLink restaurant={restaurant} />
        <a href={restaurant.source} target="_blank" rel="noreferrer">식당 정보 출처</a>
        {restaurant.coordinateSource && <a href={restaurant.coordinateSource} target="_blank" rel="noreferrer">좌표 출처</a>}
      </div>
      {restaurant.position && <CampusMap location={location} selectedId={restaurant.id} onSelect={onSelect} recommendations={recommendations} />}
      {values.length ? <>
        <div className="stats"><div>예측 대기 <strong>{waitText(restaurant.wait)}</strong></div><div>예측 대기 인원 <strong>{restaurant.queue}명</strong></div><div>예측 혼잡도 <strong>{restaurant.crowd}</strong></div></div>
        <p className="muted fine">예상 대기시간, 대기 인원, 혼잡도는 예시예요.</p>
      </> : <p className="muted">{waitText(restaurant.wait)}</p>}
      {restaurant.offset > 0 && <p className="notice">최근 방문 기록을 반영해 예측 대기시간에 {restaurant.offset}분을 더했어요.</p>}
      <h2>대표 메뉴</h2>
      <RestaurantMenu restaurant={restaurant} />
      {restaurant.menu.some(([, price]) => price != null) && <p className="muted fine">공개 자료를 기준으로 표시한 가격이며 매장 가격은 달라질 수 있어요.</p>}
      {values.length > 0 && <>
        <h2>시간대별 예측 대기시간</h2>
        <div className="chart">{values.map((wait, index) => <div key={hours[index]}><strong>{wait}분</strong><div className="bar-track"><span style={{ height: (wait / max * 100) + '%' }} /></div><small>{hours[index]}시</small></div>)}</div>
      </>}
      <button className="primary full" onClick={onPick}>이 식당으로 픽!</button>
    </section>
  </>
}

function MyPick({ visits, date, dining, openDetail }) {
  const month = date.slice(0, 7)
  const monthly = visits.filter(visit => visit.date.startsWith(month))
  const byCategory = summarize(monthly, visit => visit.category)
  const best = summarize(monthly, visit => visit.name).sort((a, b) => b.rating - a.rating || b.count - a.count)[0]
  const frequent = summarize(visits, visit => visit.name)[0]
  return <section className="panel content">
    <p className="eyebrow">{Number(month.slice(5))}월 취향표</p><h1>마이픽 💚</h1>
    <p className="muted">이번 달의 취향과 지금까지 쌓인 요일별 방문 패턴을 확인해요.</p>
    {visits.length >= 5 && <p className="notice">🏅 자주 간 식당 · {frequent.key} ({frequent.count}회)</p>}
    <h2>나의 선호 카테고리</h2>
    {byCategory.length ? byCategory.map(group => <div className="line" key={group.key}><strong>{group.key}</strong><span>{group.count}회 · 평균 {group.rating.toFixed(1)}/3</span></div>) : <p className="empty">이번 달 방문 기록이 아직 없어요.</p>}
    {best && <p className="notice">🌟 가장 만족한 식당 · {best.key} ({best.rating.toFixed(1)}/3)</p>}
    <h2>요일별 픽과 혼잡도</h2>
    {[1, 2, 3, 4, 5, 6, 0].map(day => {
      const dayVisits = visits.filter(visit => weekday(visit.date) === day)
      const groups = summarize(dayVisits, visit => visit.restaurantId)
      const top = groups.sort((a, b) => b.rating - a.rating || b.count - a.count || a.wait - b.wait)[0]
      const restaurant = dining.find(item => item.id === top?.key)
      const averageWait = dayVisits.reduce((sum, visit) => sum + visit.actual, 0) / dayVisits.length
      return <div className="line weekday" key={day}><strong>{days[day]}요일</strong>{top ? <>{restaurant
        ? <button className="text-button" onClick={event => openDetail(restaurant.id, event.currentTarget)}>{restaurant.name}</button>
        : <span>{restaurantForRecord(top.key).name} (이전 테스트)</span>}
        <span>{crowdLabel(averageWait)} · 평균 {averageWait.toFixed(1)}분</span></> : <span className="muted">기록 없음</span>}</div>
    })}
  </section>
}

function Records({ date, visits, pending, dining, onOpen }) {
  const [restaurantId, setRestaurantId] = useState(restaurants[0].id)
  return <section className="panel content">
    <p className="eyebrow">나의 점심 일지</p><h1>내 기록 📝</h1>
    <form className="manual" onSubmit={event => {
      event.preventDefault()
      const restaurant = dining.find(item => item.id === restaurantId)
      const existing = pending.find(item => item.restaurantId === restaurantId && item.date === date)
      onOpen(existing ?? { id: newVisitId(), restaurantId, date, predicted: restaurant.wait })
    }}>
      <label>방문한 식당<select value={restaurantId} onChange={event => setRestaurantId(event.target.value)}>{dining.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button className="primary">방문 기록하기</button>
    </form>
    {pending.length > 0 && <><h2>기록을 기다리는 식당</h2>
      <p className="muted">{recordReminder}</p>
      {pending.map(item => <div className="line" key={item.id}><div><strong>{restaurantForRecord(item.restaurantId).name}</strong><br /><small>{niceDate(item.date)} · {predictionText(item.predicted)}</small></div><button className="secondary" onClick={() => onOpen(item)}>지금 기록</button></div>)}
    </>}
    <h2>저장한 방문 ({visits.length})</h2>
    {visits.length ? [...visits].reverse().map(item => <article className="line" key={item.id}><div><strong>{item.name}</strong><br /><small>{item.date} ({days[weekday(item.date)]}) · {predictionText(item.predicted)} · 실제 {item.actual}분{item.reason && ' · ' + item.reason}</small>
      {typeof item.photo === 'string' && item.photo.startsWith('data:image/jpeg;base64,') && <img className="visit-photo" src={item.photo} alt={item.name + ' 음식 사진'} />}
    </div><span className="badge">{ratingLabels[item.rating]}</span></article>) : <p className="empty">아직 저장한 방문이 없어요.</p>}
  </section>
}

function VisitForm({ item, onClose, onSave }) {
  const restaurant = restaurantForRecord(item.restaurantId)
  const dialog = useRef(null)
  const submissionInProgress = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current.showModal() }, [])
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!saving) onClose() }}>
    <form onSubmit={async event => {
      event.preventDefault()
      if (submissionInProgress.current) return
      submissionInProgress.current = true
      const data = new FormData(event.currentTarget)
      setSaving(true)
      setError('')
      const retry = message => {
        setError(message)
        submissionInProgress.current = false
        setSaving(false)
      }
      let photo
      try {
        const file = data.get('photo')
        if (file.name) photo = await visitThumbnail(file)
      } catch {
        retry('사진을 열 수 없어요. 다른 사진을 선택하거나 첨부를 지워 주세요.')
        return
      }
      if (!onSave(item, Number(data.get('actual')), Number(data.get('rating')), data.get('reason'), photo)) {
        retry('브라우저에 기록을 저장할 수 없어요. 입력은 그대로 남아 있으니 저장 공간을 확인하고 다시 시도해 주세요.')
      }
    }}>
      <div className="section-title"><h2>오늘의 한 끼는 어땠나요?</h2><button type="button" className="quiet" onClick={onClose} disabled={saving}>닫기</button></div>
      <p>{restaurant.icon} <strong>{restaurant.name}</strong> · {niceDate(item.date)} · {predictionText(item.predicted)}</p>
      <label>실제 대기시간(분)<input autoFocus name="actual" type="number" min="0" required /></label>
      <fieldset><legend>만족도</legend><div className="ratings">{ratingLabels.map((label, index) => <label key={label}><input name="rating" type="radio" value={index} required />{label}</label>)}</div></fieldset>
      <label>식당 선택 이유 (선택)<select name="reason"><option value="">선택 안 함</option>{reasons.map(reason => <option key={reason}>{reason}</option>)}</select></label>
      <label>음식 사진 1장 (선택)<input name="photo" type="file" accept="image/*" disabled={saving} onChange={() => setError('')} /></label>
      <button type="button" className="quiet" disabled={saving} onClick={event => {
        event.currentTarget.form.elements.photo.value = ''
        setError('')
      }}>첨부 지우기</button>
      {error && <p role="alert" className="notice">{error}</p>}
      <button className="primary full" disabled={saving}>{saving ? '저장 중…' : '기록 저장'}</button>
    </form>
  </dialog>
}

createRoot(document.getElementById('root')).render(<App />)
