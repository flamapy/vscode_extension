/* global handleMessage:writable, flamapyReadyPromise */
// Actions that the extension adds to the engine: product lines, in products.py. It loads after
// webworker.js, whose queue then also has these.
const ideActions = handleMessage;
let productsReady;

async function loadProducts({ folder, wheels }) {
  const { pyodide } = self.flamapy;
  if (wheels.length > 0) await self.flamapy.installPlugin({ wheelRefs: wheels });
  for (const file of ['products.py', 'reasoning.py']) {
    const source = await fetch(new URL(file, folder));
    if (file !== 'reasoning.py' || pyodide.runPython('import importlib.util; importlib.util.find_spec("pysat") is not None')) {
      await pyodide.runPythonAsync(await source.text());
    }
  }
}

handleMessage = async (event) => {
  const { action, data, msgId } = event.data;
  if (!action?.startsWith('products.')) return ideActions(event);
  try {
    await flamapyReadyPromise;
    productsReady ??= loadProducts(self.productAssets);
    await productsReady;
    const { pyodide } = self.flamapy;
    if (!pyodide.globals.get('product_actions').has(action)) throw new Error('This needs the SAT solver. Install it with "Install or Remove Solvers…".');
    pyodide.globals.set('product_request', JSON.stringify(data ?? null));
    const results = await pyodide.runPythonAsync(
      `product_actions[${JSON.stringify(action)}](json.loads(product_request))`,
    );
    self.postMessage({ results: JSON.parse(results), action, msgId });
  } catch (error) {
    self.postMessage({ error: error.message, action, msgId });
  }
};
