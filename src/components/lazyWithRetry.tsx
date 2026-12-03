import React, { ComponentType, LazyExoticComponent } from 'react';
import { importWithRetry, ImportRetryOptions, prewarmModule } from '../lib/dynamicImport';

export interface LazyWithRetryResult<P extends object> {
  Component: React.FC<P>;
  prewarm: () => void;
}

/**
 * Wraps React.lazy with shared prewarming and automatic retries on transient
 * module fetch failures. If a load fails after retries, the internal lazy wrapper
 * is reset so a subsequent mount attempt does not remain stuck on a poisoned
 * React.lazy rejection.
 */
export function lazyWithRetry<M, P extends object = Record<string, never>>(
  importer: () => Promise<M>,
  pickExport: (mod: M) => ComponentType<P>,
  options: ImportRetryOptions = {}
): LazyWithRetryResult<P> {
  let inFlight: Promise<{ default: ComponentType<P> }> | null = null;
  let lazyComponent: LazyExoticComponent<ComponentType<P>> | null = null;

  const loadDefaultExport = (): Promise<{ default: ComponentType<P> }> => {
    if (!inFlight) {
      inFlight = importWithRetry(importer, options)
        .then((mod) => ({ default: pickExport(mod) }))
        .catch((err) => {
          inFlight = null;
          lazyComponent = null;
          throw err;
        });
    }
    return inFlight;
  };

  const getLazyComponent = (): LazyExoticComponent<ComponentType<P>> => {
    if (!lazyComponent) {
      lazyComponent = React.lazy(loadDefaultExport);
    }
    return lazyComponent;
  };

  const Component: React.FC<P> = (props) => {
    const LazyTarget = getLazyComponent();
    return <LazyTarget {...props} />;
  };

  const prewarm = () => {
    prewarmModule(loadDefaultExport);
  };

  return { Component, prewarm };
}
