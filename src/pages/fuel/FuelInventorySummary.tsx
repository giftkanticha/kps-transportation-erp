import { useState, useMemo } from 'react'
import { db } from '../../lib/db'
import { useList } from '../../hooks/useTable'
import type { FuelRecord, FuelStock, Vehicle } from '../../types'
import { Field, PrintButton, FontScaleControl, SegmentedFilter } from '../../components/ui'
import { isStockAdjustment } from './fuelStockHelpers'

const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
]

function daysInMonth(year: number, month1to12: number): number {
  return new Date(year, month1to12, 0).getDate()
}
function isoDate(year: number, month1to12: number, day: number): string {
  return `${year}-${String(month1to12).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
// Factory-tank fills are tagged with the literal Thai string by both
// ExpressFuelLog (source=FACTORY_TANK → 'ถังโรงงาน') and DispatchRoundClose.
// The previous exclusion-list ('PTT' / 'Shell' / …) accidentally classified
// the new Thai supplier names ('บริษัท ปตท.' etc.) as factory, leaking
// external pumps into the factory daily ledger.
const isFactoryStation = (station: string) => station === 'ถังโรงงาน'

// กลุ่มผู้ใช้น้ำมัน — แบ่งเหมือนหน้ารายงานน้ำมัน (รถที่ไม่ระบุกลุ่ม = ขนส่ง)
type OutGroup = 'TRANSPORT' | 'FACTORY'
type ReportView = 'ALL' | 'SPLIT' | OutGroup

const GROUP_LABEL: Record<OutGroup, string> = {
  TRANSPORT: 'ขนส่ง',
  FACTORY: 'โรงงานและอุปกรณ์',
}
const groupOf = (v: Vehicle | undefined): OutGroup =>
  v?.groupKind === 'INTERNAL' || v?.groupKind === 'EQUIPMENT' ? 'FACTORY' : 'TRANSPORT'

export function FuelInventorySummary() {
  const today = new Date()
  const [month, setMonth] = useState(today.getMonth() + 1)
  const [year, setYear] = useState(today.getFullYear())

  const { data: allStocks = [] } = useList<FuelStock>('fuel_stock')
  const { data: allFuelings = [] } = useList<FuelRecord>('fuel_records')
  const { data: vehicles = [], isLoading: vehiclesLoading } = useList<Vehicle>('vehicles')
  const vehicleById = useMemo(() => new Map(vehicles.map(v => [v.id, v])), [vehicles])
  const [view, setView] = useState<ReportView>('ALL')
  const factoryFuelings = useMemo(
    () => allFuelings.filter(f => isFactoryStation(f.station)),
    [allFuelings],
  )

  const days = daysInMonth(year, month)
  const monthStartISO = isoDate(year, month, 1)

  const dailyRows = useMemo(() => {
    const carryIn = allStocks.filter(s => s.date < monthStartISO).reduce((sum, s) => sum + s.liters, 0)
    const carryOut = factoryFuelings.filter(f => f.date < monthStartISO).reduce((sum, f) => sum + f.liters, 0)
    let balance = carryIn - carryOut
    const rows = []
    for (let d = 1; d <= days; d++) {
      const iso = isoDate(year, month, d)
      const dayStocks = allStocks.filter(s => s.date === iso)
      // รับเข้าจริง กับ ปรับยอดตามนับจริง แยกคอลัมน์ — ปรับยอดติดลบได้
      const dayIn = dayStocks.filter(s => !isStockAdjustment(s)).reduce((sum, s) => sum + s.liters, 0)
      const dayAdj = dayStocks.filter(isStockAdjustment).reduce((sum, s) => sum + s.liters, 0)
      const dayFuelings = factoryFuelings.filter(f => f.date === iso)
      const dayOut = dayFuelings.reduce((sum, f) => sum + f.liters, 0)
      const outBy: Record<OutGroup, number> = { TRANSPORT: 0, FACTORY: 0 }
      // ลิตรต่อคันในวันนั้น แยกตามกลุ่ม
      const byVehicle: Record<OutGroup, Map<string, number>> = { TRANSPORT: new Map(), FACTORY: new Map() }
      for (const f of dayFuelings) {
        const v = vehicleById.get(f.vehicleId)
        const g = groupOf(v)
        const plate = v?.plate ?? 'ไม่พบทะเบียน'
        outBy[g] += f.liters
        byVehicle[g].set(plate, (byVehicle[g].get(plate) ?? 0) + f.liters)
      }
      const brought = balance
      balance = brought + dayIn + dayAdj - dayOut
      rows.push({ day: d, date: `${String(d).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year + 543}`, brought, in: dayIn, adj: dayAdj, out: dayOut, outBy, byVehicle, balance })
    }
    return rows
  }, [allStocks, factoryFuelings, vehicleById, year, month, days, monthStartISO])

  const monthTotals = useMemo(() => ({
    totalIn: dailyRows.reduce((s, r) => s + r.in, 0),
    totalAdj: dailyRows.reduce((s, r) => s + r.adj, 0),
    totalOut: dailyRows.reduce((s, r) => s + r.out, 0),
    outBy: {
      TRANSPORT: dailyRows.reduce((s, r) => s + r.outBy.TRANSPORT, 0),
      FACTORY: dailyRows.reduce((s, r) => s + r.outBy.FACTORY, 0),
    } as Record<OutGroup, number>,
    opening: dailyRows[0]?.brought ?? 0,
    closing: dailyRows[dailyRows.length - 1]?.balance ?? 0,
  }), [dailyRows])

  const group: OutGroup | null = view === 'TRANSPORT' || view === 'FACTORY' ? view : null
  const split = view === 'SPLIT'
  const reportTitle = group
    ? `รายงานน้ำมันออกจากคลังโรงงาน — ${GROUP_LABEL[group]}`
    : split
      ? 'รายงานสรุปคลังน้ำมันโรงงาน (แยกขนส่ง / โรงงานและอุปกรณ์)'
      : 'รายงานสรุปคลังน้ำมันโรงงาน'
  const outCell = (liters: number, key?: string) => (
    <td key={key} className="num right mono" style={{ color: liters > 0 ? '#A32D2D' : 'var(--text-muted)' }}>
      {liters > 0 ? `−${db.fmt(liters)}` : '—'}
    </td>
  )

  return (
    <div className="print-area">
      {/* Controls (no-print) */}
      <div className="page-head no-print">
        <div>
          <h1 className="page-title">สรุปคลังน้ำมันรวม</h1>
          <div className="page-sub">รายงานรายวันต่อเดือน • พิมพ์ได้</div>
        </div>
        <div className="actions" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <FontScaleControl />
          <PrintButton orientation="portrait" label="พิมพ์รายงาน" />
        </div>
      </div>

      <div className="card pad no-print" style={{ marginBottom: 18 }}>
        <div className="row" style={{ gap: 14, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="เดือน">
            <select value={month} onChange={e => setMonth(Number(e.target.value))} style={{ width: 160 }}>
              {THAI_MONTHS_FULL.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
            </select>
          </Field>
          <Field label="ปี (พ.ศ.)">
            <select value={year} onChange={e => setYear(Number(e.target.value))} style={{ width: 120 }}>
              {Array.from({ length: 11 }, (_, i) => 2025 + i).map(y => <option key={y} value={y}>{y + 543}</option>)}
            </select>
          </Field>
          <Field label="รูปแบบรายงาน (พิมพ์ตามที่เลือก)">
            <SegmentedFilter<ReportView>
              value={view}
              onChange={setView}
              options={[
                { value: 'ALL', label: 'รวมทั้งหมด' },
                { value: 'SPLIT', label: 'รวม แยกคอลัมน์' },
                { value: 'TRANSPORT', label: '🚛 ขนส่ง' },
                { value: 'FACTORY', label: '🏭 โรงงานและอุปกรณ์' },
              ]}
            />
          </Field>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid-4 no-print" style={{ marginBottom: 18, gap: 14 }}>
        <div className="card kpi">
          <div className="label">ยอดเปิดเดือน</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
            {db.fmt(monthTotals.opening)} <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>ลิตร</span>
          </div>
        </div>
        <div className="card kpi">
          <div className="label">น้ำมันเข้ารวม</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 6, color: '#166534' }}>
            +{db.fmt(monthTotals.totalIn)} <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>ลิตร</span>
          </div>
        </div>
        <div className="card kpi">
          <div className="label">น้ำมันออกรวม</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 6, color: '#A32D2D' }}>
            −{db.fmt(monthTotals.totalOut)} <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>ลิตร</span>
          </div>
          {!vehiclesLoading && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              ขนส่ง {db.fmt(monthTotals.outBy.TRANSPORT)} · โรงงานและอุปกรณ์ {db.fmt(monthTotals.outBy.FACTORY)}
            </div>
          )}
        </div>
        <div className="card kpi">
          <div className="label">คงเหลือสิ้นเดือน</div>
          <div className="mono" style={{ fontSize: 22, fontWeight: 700, marginTop: 6, color: 'var(--primary)' }}>
            {db.fmt(monthTotals.closing)} <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>ลิตร</span>
          </div>
        </div>
      </div>

      {/* Print header */}
      <div className="kps-print-header print-only">
        <p className="co">KPS Transportations</p>
        <p className="ttl">{reportTitle}</p>
        <p className="sub">{THAI_MONTHS_FULL[month - 1]} พ.ศ. {year + 543}</p>
        <p className="ts">พิมพ์เมื่อ {new Date().toLocaleString('th-TH')}</p>
      </div>

      {/* Daily table */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="head">
          <h3>{group ? `น้ำมันออก — ${GROUP_LABEL[group]}` : 'สรุปน้ำมันคลังโรงงานรายวัน'} — {THAI_MONTHS_FULL[month - 1]} {year + 543}</h3>
        </div>
        <div className="tbl-wrap" style={{ border: 'none', borderRadius: 0 }}>
          {view !== 'ALL' && vehiclesLoading ? (
            <div className="empty" style={{ padding: 40 }}>กำลังโหลดข้อมูลรถ…</div>
          ) : group ? (
          <table className="tbl">
            <thead>
              <tr>
                <th style={{ width: 110 }}>วันที่</th>
                <th>ทะเบียน / อุปกรณ์ (ลิตร)</th>
                <th className="right" style={{ width: 150 }}>น้ำมันออก (ลิตร)</th>
              </tr>
            </thead>
            <tbody>
              {dailyRows.map(r => (
                <tr key={r.day}>
                  <td className="mono" style={{ fontWeight: 500 }}>{r.date}</td>
                  <td style={{ whiteSpace: 'normal' }}>
                    {[...r.byVehicle[group]].map(([plate, l]) => `${plate} (${db.fmt(l)})`).join(', ') || '—'}
                  </td>
                  {outCell(r.outBy[group])}
                </tr>
              ))}
              <tr style={{ background: 'var(--primary-50)', fontWeight: 700 }}>
                <td colSpan={2}>รวมทั้งเดือน — {GROUP_LABEL[group]}</td>
                {outCell(monthTotals.outBy[group])}
              </tr>
            </tbody>
          </table>
          ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th style={{ width: 110 }}>วันที่</th>
                <th className="right">ยอดยกมา (ลิตร)</th>
                <th className="right">น้ำมันเข้า (ลิตร)</th>
                {split ? (
                  <>
                    <th className="right">ออก ขนส่ง (ลิตร)</th>
                    <th className="right">ออก โรงงานและอุปกรณ์ (ลิตร)</th>
                  </>
                ) : (
                  <th className="right">น้ำมันออก (ลิตร)</th>
                )}
                <th className="right">ปรับยอดนับจริง (ลิตร)</th>
                <th className="right">คงเหลือ (ลิตร)</th>
              </tr>
            </thead>
            <tbody>
              {dailyRows.map(r => (
                <tr key={r.day}>
                  <td className="mono" style={{ fontWeight: 500 }}>{r.date}</td>
                  <td className="num right mono muted">{db.fmt(r.brought)}</td>
                  <td className="num right mono" style={{ color: r.in > 0 ? '#166534' : 'var(--text-muted)' }}>
                    {r.in > 0 ? `+${db.fmt(r.in)}` : '—'}
                  </td>
                  {split
                    ? [outCell(r.outBy.TRANSPORT, 't'), outCell(r.outBy.FACTORY, 'f')]
                    : outCell(r.out)}
                  <td className="num right mono" style={{ color: r.adj < 0 ? '#A32D2D' : r.adj > 0 ? '#166534' : 'var(--text-muted)', fontWeight: r.adj !== 0 ? 600 : 400 }}>
                    {r.adj !== 0 ? `${r.adj > 0 ? '+' : '−'}${db.fmt(Math.abs(r.adj))}` : '—'}
                  </td>
                  <td className="num right mono" style={{ fontWeight: 700, color: 'var(--primary)' }}>
                    {db.fmt(r.balance)}
                  </td>
                </tr>
              ))}
              <tr style={{ background: 'var(--primary-50)', fontWeight: 700 }}>
                <td>รวมทั้งเดือน</td>
                <td className="num right mono">—</td>
                <td className="num right mono" style={{ color: '#166534' }}>+{db.fmt(monthTotals.totalIn)}</td>
                {split
                  ? [outCell(monthTotals.outBy.TRANSPORT, 't'), outCell(monthTotals.outBy.FACTORY, 'f')]
                  : outCell(monthTotals.totalOut)}
                <td className="num right mono" style={{ color: monthTotals.totalAdj < 0 ? '#A32D2D' : '#166534' }}>
                  {monthTotals.totalAdj !== 0 ? `${monthTotals.totalAdj > 0 ? '+' : '−'}${db.fmt(Math.abs(monthTotals.totalAdj))}` : '—'}
                </td>
                <td className="num right mono" style={{ color: 'var(--primary)' }}>{db.fmt(monthTotals.closing)}</td>
              </tr>
            </tbody>
          </table>
          )}
        </div>
      </div>

      {/* Signature block (print only) */}
      <div className="kps-print-sig print-only">
        <div className="kps-print-sig-slot">
          <div className="line">ผู้จัดทำ</div>
          <div className="name">(.....................................)</div>
          <div className="date">วันที่ ......./......./.......</div>
        </div>
        <div className="kps-print-sig-slot">
          <div className="line">ผู้อนุมัติ</div>
          <div className="name">(.....................................)</div>
          <div className="date">วันที่ ......./......./.......</div>
        </div>
      </div>
    </div>
  )
}
