import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
  type LazyExoticComponent,
} from 'react';

export async function loadWithRetry<T>(
  loader: () => Promise<T>,
  retries = 1,
  delayMs = 250,
): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await loader();
    } catch (error) {
      if (attempt >= retries) {
        throw error;
      }
      attempt += 1;
      if (delayMs > 0) {
        await new Promise<void>((resolve) => {
          globalThis.setTimeout(resolve, delayMs);
        });
      }
    }
  }
}

const lazyResetRegistry = new Set<() => void>();

export function resetAllLazyWithRetry(): void {
  for (const reset of lazyResetRegistry) {
    reset();
  }
}

export type RetryableLazyComponent<T extends ComponentType<any>> = ComponentType<
  ComponentProps<T>
> & {
  reset: () => void;
};

export type LazyModuleLoader<T extends ComponentType<any>> = (() => Promise<{ default: T }>) & {
  peek?: () => { default: T } | null;
};

export function lazyWithRetry<T extends ComponentType<any>>(
  loader: LazyModuleLoader<T>,
  options?: { retries?: number; delayMs?: number },
): RetryableLazyComponent<T> {
  const retries = options?.retries ?? 1;
  const delayMs = options?.delayMs ?? 250;

  let currentLazy: LazyExoticComponent<T> = lazy(() => loadWithRetry(loader, retries, delayMs));

  const reset = () => {
    currentLazy = lazy(() => loadWithRetry(loader, retries, delayMs));
  };

  lazyResetRegistry.add(reset);

  const RetryableLazy = ((props: ComponentProps<T>) => {
    const preloaded = loader.peek?.();
    if (preloaded) {
      return createElement(preloaded.default, props);
    }
    return createElement(currentLazy, props);
  }) as RetryableLazyComponent<T>;
  RetryableLazy.reset = reset;
  return RetryableLazy;
}
