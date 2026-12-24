/* global handleMessage:writable, flamapyReadyPromise */
// Actions that the extension adds to the engine: product lines, in products.py. It loads after
// webworker.js, whose queue then also has these.
const ideActions = handleMessage;
let productsReady;

async function loadProducts({ folder, wheels }) {
  const { pyodide } = self.flamapy;
  const source = await fetch(new URL('products.py', folder));
  if (wheels.length > 0) await self.flamapy.installPlugin({ wheelRefs: wheels });
  await pyodide.runPythonAsync(await source.text());
}

handleMessage = async (event) => {
  const { action, data, msgId } = event.data;
  if (!action?.startsWith('products.')) return ideActions(event);
  try {
    await flamapyReadyPromise;
    productsReady ??= loadProducts(self.productAssets);
    await productsReady;
    const { pyodide } = self.flamapy;
    pyodide.globals.set('product_request', JSON.stringify(data ?? null));
    const results = await pyodide.runPythonAsync(
      `product_actions[${JSON.stringify(action)}](json.loads(product_request))`,
    );
    self.postMessage({ results: JSON.parse(results), action, msgId });
  } catch (error) {
    self.postMessage({ error: error.message, action, msgId });
  }
};
