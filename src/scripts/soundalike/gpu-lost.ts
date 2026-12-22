// Round nineteen: did the graphics card give up partway through? An Extra large smoke run stopped at text 11 of 13 with
// "The current Object has already been disposed": WebLLM drops its graphics objects when the browser loses the graphics
// device (a driver reset, or the card running out of memory after hours of work), and the next request finds them gone.
// That isn't the same as a card that can't run the model at all, so the page restarts the AI and tries again once.

const LOST = [
  /already been disposed/i,
  /device (was |is |has been )?lost/i,
  /GPUDevice.*(lost|destroyed)/i,
  /instance (was )?dropped/i,
  /DXGI_ERROR/i,
  /out of memory/i,
];

/** Is this error the graphics card stopping partway, which a fresh start of the AI model may fix? */
export function gpuLost(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '');
  return LOST.some((re) => re.test(text));
}
