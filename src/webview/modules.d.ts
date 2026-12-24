// The components of the IDE have no types.
declare module '@flamapy/web-ui/src/*' {
  import type { ComponentType } from 'react';
  const Component: ComponentType<Record<string, unknown>>;
  export default Component;
}
