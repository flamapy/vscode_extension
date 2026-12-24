import type { EngineWorkerService, ValidationResult } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';

// These do not read the model that the engine has loaded.
const WITHOUT_MODEL = new Set([
  'importModel', 'getMetricNames', 'getPluginCatalog', 'installPlugin', 'answerQuestion', 'undoAnswer',
]);

/**
 * The engine has one model at a time, and VS Code many. Returns a function that makes a view
 * of the engine for one model, which loads it before a call when the engine has another.
 */
export function sharedModelWorker<Place>(
  worker: EngineWorkerService,
  /** The files that a model imports, by their path from it. Undefined when it imports none. */
  importsOf: (text: string, place: Place) => Promise<Record<string, string>> | undefined = () => undefined,
): (text: () => string, place?: Place) => EngineWorkerService {
  /** The model that the engine will have when the calls so far end. */
  let loaded: string | null = null;
  worker.onStateChange(() => {
    if (!worker.isLoaded) loaded = null;
  });

  type Files = Record<string, string> | undefined;
  const keyOf = (text: string, files: Files) => (files ? JSON.stringify([text, files]) : text);

  async function validate(text: string, files: Files, options?: { signal?: AbortSignal }): Promise<ValidationResult> {
    const key = keyOf(text, files);
    loaded = key;
    try {
      // Before the model, in the same queue.
      if (files) void worker.call('products.setImports', files, options).catch(() => {});
      return (await worker.call('validateModel', text, options)) as ValidationResult;
    } catch (error) {
      if (loaded === key) loaded = null;
      throw error;
    }
  }

  return (text, place) => {
    const call: EngineWorkerService['call'] = async (action, data, options) => {
      if (WITHOUT_MODEL.has(action)) return worker.call(action, data, options);
      let model = action === 'validateModel' ? (data as string) : text();
      const reading = place && importsOf(model, place);
      const files = reading && (await reading);
      if (action === 'validateModel') return validate(model, files, options);
      if (reading) model = text();
      if (loaded === keyOf(model, files)) return worker.call(action, data, options);
      // Both calls go to the queue of the engine together, so nothing comes between them.
      const [validation, result] = await Promise.allSettled([
        validate(model, files, options),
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
