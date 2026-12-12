import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

interface VirtualizedSimpleListProps<T> {
  items: T[];
  estimateHeight?: number;
  renderItem: (item: T, index: number) => React.ReactNode;
  getItemKey?: (item: T, index: number) => string | number;
  className?: string;
  autoScrollBottomKey?: string | number;
  topContent?: React.ReactNode;
  bottomContent?: React.ReactNode;
  onNearBottomChange?: (isNearBottom: boolean) => void;
  onReachTop?: () => void;
  forceScrollTrigger?: string | number;
  initialNearBottom?: boolean;
}

function resolveDefaultKey<T>(item: T, index: number): string | number {
  if (item && typeof item === 'object') {
    const rec = item as { clientTempId?: string; id?: string };
    if (rec.clientTempId) return rec.clientTempId;
    if (rec.id) return rec.id;
  }
  return index;
}

export function VirtualizedSimpleList<T>({
  items,
  estimateHeight = 64,
  renderItem,
  getItemKey,
  className = '',
  autoScrollBottomKey,
  topContent,
  bottomContent,
  onNearBottomChange,
  onReachTop,
  forceScrollTrigger,
  initialNearBottom = true
}: VirtualizedSimpleListProps<T>) {
  const parentRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const prevKeyRef = useRef<string | number | undefined>(undefined);
  const prevForceTriggerRef = useRef<string | number | undefined>(forceScrollTrigger);
  const prevLenRef = useRef<number>(items.length);
  const latestGetItemKeyRef = useRef(getItemKey);
  latestGetItemKeyRef.current = getItemKey;
  const latestOnNearBottomChangeRef = useRef(onNearBottomChange);
  latestOnNearBottomChangeRef.current = onNearBottomChange;
  const latestOnReachTopRef = useRef(onReachTop);
  latestOnReachTopRef.current = onReachTop;
  const itemsLengthRef = useRef<number>(items.length);
  itemsLengthRef.current = items.length;

  const prevFirstKeyRef = useRef<string | number | undefined>(
    items.length > 0 ? (getItemKey ? getItemKey(items[0], 0) : resolveDefaultKey(items[0], 0)) : undefined
  );
  const prevLastKeyRef = useRef<string | number | undefined>(
    items.length > 0
      ? getItemKey
        ? getItemKey(items[items.length - 1], items.length - 1)
        : resolveDefaultKey(items[items.length - 1], items.length - 1)
      : undefined
  );
  const prevScrollHeightRef = useRef<number>(0);
  const prevScrollTopRef = useRef<number>(0);
  const isNearBottomRef = useRef<boolean>(initialNearBottom);
  const pinLockUntilRef = useRef<number>(0);
  const isPrependingRef = useRef<boolean>(false);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateHeight,
    getItemKey: (index) => {
      const item = items[index];
      if (item === undefined) return index;
      const fn = latestGetItemKeyRef.current;
      return fn ? fn(item, index) : resolveDefaultKey(item, index);
    },
    overscan: 6
  });

  const pinToBottom = useCallback(
    (forceLock = false) => {
      const el = parentRef.current;
      if (!el) return;
      if (forceLock) {
        pinLockUntilRef.current = Date.now() + 400;
        isNearBottomRef.current = true;
        latestOnNearBottomChangeRef.current?.(true);
      }
      const len = itemsLengthRef.current;
      if (len > 0) {
        try {
          virtualizer.scrollToIndex(len - 1, { align: 'end', behavior: 'auto' });
        } catch {}
      }
      el.scrollTop = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
      prevScrollHeightRef.current = el.scrollHeight;
    },
    [virtualizer]
  );

  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      virtualizer.measure();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-ui-scale-active', 'style']
    });
    return () => observer.disconnect();
  }, [virtualizer]);

  useEffect(() => {
    if (autoScrollBottomKey === undefined || typeof ResizeObserver === 'undefined') return;
    const parentEl = parentRef.current;
    const innerEl = innerRef.current;
    if (!parentEl && !innerEl) return;

    const ro = new ResizeObserver(() => {
      if (isPrependingRef.current) return;
      if (!isNearBottomRef.current && Date.now() >= pinLockUntilRef.current) return;
      const el = parentRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
      prevScrollHeightRef.current = el.scrollHeight;
    });
    if (parentEl) ro.observe(parentEl);
    if (innerEl) ro.observe(innerEl);
    return () => ro.disconnect();
  }, [autoScrollBottomKey]);

  useLayoutEffect(() => {
    if (autoScrollBottomKey === undefined) return;
    const el = parentRef.current;
    if (!el) return;

    const keyFn = latestGetItemKeyRef.current;
    const firstKey =
      items.length > 0 ? (keyFn ? keyFn(items[0], 0) : resolveDefaultKey(items[0], 0)) : undefined;
    const lastKey =
      items.length > 0
        ? keyFn
          ? keyFn(items[items.length - 1], items.length - 1)
          : resolveDefaultKey(items[items.length - 1], items.length - 1)
        : undefined;

    const isInitialMount = prevKeyRef.current === undefined;
    const keyChanged = autoScrollBottomKey !== prevKeyRef.current;
    const forceTriggered =
      forceScrollTrigger !== undefined && forceScrollTrigger !== prevForceTriggerRef.current;
    const prepended =
      !keyChanged &&
      !forceTriggered &&
      items.length > prevLenRef.current &&
      firstKey !== prevFirstKeyRef.current &&
      lastKey === prevLastKeyRef.current;
    const appendedAtTail =
      !keyChanged &&
      !prepended &&
      items.length > 0 &&
      lastKey !== prevLastKeyRef.current &&
      (items.length >= prevLenRef.current || firstKey !== prevFirstKeyRef.current);

    const prevH = prevScrollHeightRef.current;
    prevKeyRef.current = autoScrollBottomKey;
    prevForceTriggerRef.current = forceScrollTrigger;
    prevLenRef.current = items.length;
    prevFirstKeyRef.current = firstKey;
    prevLastKeyRef.current = lastKey;

    if (prepended) {
      isPrependingRef.current = true;
      const delta = el.scrollHeight - prevH;
      if (delta > 0) {
        el.scrollTop += delta;
        prevScrollTopRef.current = el.scrollTop;
      }
      prevScrollHeightRef.current = el.scrollHeight;
      requestAnimationFrame(() => {
        isPrependingRef.current = false;
      });
      return;
    }

    const shouldPinOnKeyChange = keyChanged && (!isInitialMount || initialNearBottom || forceTriggered);
    if (shouldPinOnKeyChange || forceTriggered || (appendedAtTail && isNearBottomRef.current)) {
      pinToBottom(true);
      const raf1 = requestAnimationFrame(() => {
        if (isNearBottomRef.current || Date.now() < pinLockUntilRef.current) {
          pinToBottom(false);
        }
      });
      return () => cancelAnimationFrame(raf1);
    }

    prevScrollHeightRef.current = el.scrollHeight;
  }, [autoScrollBottomKey, forceScrollTrigger, items, initialNearBottom, pinToBottom]);

  const handleScroll = () => {
    const el = parentRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const scrolledUpByUser = currentTop < prevScrollTopRef.current - 4;
    prevScrollTopRef.current = currentTop;
    prevScrollHeightRef.current = el.scrollHeight;
    if (currentTop <= 40) {
      latestOnReachTopRef.current?.();
    }
    const near = el.scrollHeight - currentTop - el.clientHeight < 140;
    if (!near && !scrolledUpByUser && Date.now() < pinLockUntilRef.current) {
      el.scrollTop = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
      return;
    }
    if (scrolledUpByUser) {
      pinLockUntilRef.current = 0;
    }
    if (near !== isNearBottomRef.current) {
      isNearBottomRef.current = near;
      latestOnNearBottomChangeRef.current?.(near);
    }
  };

  return (
    <div ref={parentRef} onScroll={handleScroll} className={`overflow-y-auto modal-scroll-container ${className}`}>
      {topContent}
      <div ref={innerRef} style={{ height: `${virtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vRow) => {
          const item = items[vRow.index];
          if (item === undefined) return null;
          const rowKey = getItemKey ? getItemKey(item, vRow.index) : resolveDefaultKey(item, vRow.index);
          return (
            <div
              key={rowKey}
              data-index={vRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vRow.start}px)`
              }}
            >
              {renderItem(item, vRow.index)}
            </div>
          );
        })}
      </div>
      {bottomContent}
    </div>
  );
}

