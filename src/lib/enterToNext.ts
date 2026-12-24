import type { KeyboardEvent } from 'react'

const FIELD_SELECTOR = ['input', 'select']
  .map(t => `${t}:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([disabled]):not([readonly])`)
  .join(', ')
/** ปุ่มบันทึกหลักของฟอร์ม — ปุ่ม .sm ในตาราง/ฟิลเตอร์ไม่นับ */
const SUBMIT_SELECTOR = '[data-enter-final]:not([disabled]), .btn.primary:not(.sm):not([disabled])'

/** ช่องค้นหา — Enter ไม่ย้ายช่อง และไม่ถูกย้ายไปหา */
const isSkipped = (el: Element) => el.closest('[data-enter-skip]') !== null

const isVisible = (el: HTMLElement) => el.tabIndex !== -1 && el.getClientRects().length > 0

/** ถ้าอยู่ใน modal (position: fixed) ให้วนเฉพาะใน modal นั้น ไม่หลุดไปหน้าด้านหลัง */
function scopeOf(target: HTMLElement): HTMLElement {
  for (let el = target.parentElement; el; el = el.parentElement) {
    if (getComputedStyle(el).position === 'fixed') return el
  }
  return target.closest<HTMLElement>('.content') ?? document.body
}

export function focusField(el: HTMLElement | null | undefined) {
  if (!el) return
  el.focus()
  // เลือกข้อความเดิมทั้งช่องเหมือนกด Tab — พิมพ์ทับได้เลย
  if (el instanceof HTMLInputElement && el.type !== 'date') el.select()
}

export function fieldsIn(container: Element): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FIELD_SELECTOR))
    .filter(el => isVisible(el) && !isSkipped(el))
}

/** โฟกัสช่องกรอก หรือปุ่มบันทึก ที่อยู่ถัดจาก target */
export function focusAfter(target: HTMLElement) {
  const next = Array.from(scopeOf(target).querySelectorAll<HTMLElement>(`${FIELD_SELECTOR}, ${SUBMIT_SELECTOR}`))
    .find(el =>
      (target.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      && isVisible(el) && !isSkipped(el))
  focusField(next)
}

/**
 * กด Enter ในช่องกรอก → ย้ายโฟกัสไปช่องถัดไปในฟอร์ม เหมือนกด Tab.
 * ผูกครั้งเดียวที่ App (ครอบทุกหน้า) — textarea/ปุ่ม/Shift+Enter/<form> ปล่อยตามปกติ
 * และช่องที่จัดการ Enter เองให้เรียก preventDefault().
 * พอหมดช่องจะโฟกัสปุ่มบันทึก ให้กด Enter ซ้ำเพื่อยืนยัน.
 */
export function enterToNext(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Enter' || e.shiftKey || e.defaultPrevented || e.nativeEvent.isComposing) return
  const target = e.target as HTMLElement
  if (!target.matches?.(FIELD_SELECTOR) || isSkipped(target) || target.closest('form')) return
  e.preventDefault()
  if (!e.repeat) focusAfter(target)
}
