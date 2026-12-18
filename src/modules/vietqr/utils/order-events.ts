import type { VietqrTransactionStatus } from "../constants"

export type VietqrOrderRealtimeEvent = {
  order_id: string
  status: VietqrTransactionStatus
  payment_status?: string
  updated_at: string
}

type OrderEventListener = (event: VietqrOrderRealtimeEvent) => void

const orderListeners = new Map<string, Set<OrderEventListener>>()

export function emitVietqrOrderEvent(
  orderId: string,
  event: Omit<VietqrOrderRealtimeEvent, "order_id" | "updated_at">
): void {
  if (!orderId) {
    return
  }
  const listeners = orderListeners.get(orderId)
  if (!listeners || listeners.size === 0) {
    return
  }
  const payload: VietqrOrderRealtimeEvent = {
    order_id: orderId,
    status: event.status,
    payment_status: event.payment_status,
    updated_at: new Date().toISOString(),
  }
  for (const listener of Array.from(listeners)) {
    try {
      listener(payload)
    } catch {
      // Ignore individual subscriber callback errors
    }
  }
}

export function subscribeVietqrOrderEvent(
  orderId: string,
  listener: OrderEventListener
): () => void {
  if (!orderId) {
    return () => undefined
  }
  let listeners = orderListeners.get(orderId)
  if (!listeners) {
    listeners = new Set()
    orderListeners.set(orderId, listeners)
  }
  listeners.add(listener)

  return () => {
    const current = orderListeners.get(orderId)
    if (!current) {
      return
    }
    current.delete(listener)
    if (current.size === 0) {
      orderListeners.delete(orderId)
    }
  }
}
