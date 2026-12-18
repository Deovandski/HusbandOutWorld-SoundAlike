// Runs the language model off the page's main thread, so typing and scrolling stay smooth while it thinks.
// WebLLM does the work; this file only connects it to the page (see engines.ts).
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg: MessageEvent) => handler.onmessage(msg);
