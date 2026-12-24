import type { EngineWorkerService, ValidationResult } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';

// These do not read the model that the engine has loaded.
const WITHOUT_MODEL = new Set([
  'importModel', 'getMetricNames', 'getPluginCatalog', 'installPlugin', 'answerQuestion', 'undoAnswer',
  // These get the description of the model.
  'products.propagate', 'products.explain', 'products.complete', 'products.cover', 'products.defects', 'products.compare',
]);

/**
 * The engine has one model at a time, and VS Code many. Returns a function that makes a view
 * of the engine for one model, which loads it before a call when the engine has another.
 */
export function sharedModelWorker(worker: EngineWorkerService): (text: () => string) => EngineWorkerService {
  /** The model that the engine will have when the calls so far end. */
  let loaded: string | null = null;
  worker.onStateChange(() => {
    if (!worker.isLoaded) loaded = null;
  });

  async function validate(text: string, options?: { signal?: AbortSignal }): Promise<ValidationResult> {
    loaded = text;
    try {
      return (await worker.call('validateModel', text, options)) as ValidationResult;
    } catch (error) {
      if (loaded === text) loaded = null;
      throw error;
    }
  }

  return (text) => {
    const call: EngineWorkerService['call'] = async (action, data, options) => {
      if (action === 'validateModel') return validate(data as string, options);
      if (WITHOUT_MODEL.has(action) || loaded === text()) return worker.call(action, data, options);
      // Both calls go to the queue of the engine together, so nothing comes between them.
      const [validation, result] = await Promise.allSettled([
        validate(text(), options),
        worker.call(action, data, options),
      ]);
      if (validation.status === 'rejected') throw validation.reason;
      if (!validation.value.valid) throw new Error('The model is not valid.');
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    };
    return new Proxy(worker, {
      get: (target, property) => (property === 'call' ? call : Reflect.get(target, property)),
    });
  };
}
