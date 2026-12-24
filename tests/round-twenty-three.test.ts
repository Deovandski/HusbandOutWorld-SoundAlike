// Round twenty-three (Deovandski, Dec 24, 2026: "Build it"): SoundAlike with every model kept on his own computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filesToCopy, localHfHost, localModelList, readLocal } from '../src/scripts/soundalike/local-models.ts';
import { localJson, mlcRecord } from '../tools/offline.ts';

// The shape of WebLLM's built model list (lib/index.js, version 0.2.89).
const WEBLLM = `
const modelVersion = "v0_2_87/base";
const modelLibURLPrefix = "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/";
        {
            model: "https://huggingface.co/mlc-ai/Qwen3.5-4B-q4f16_1-MLC",
            model_id: "Qwen3.5-4B-q4f16_1-MLC",
            model_lib: modelLibURLPrefix +
                modelVersion +
                "/Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm",
            vram_required_MB: 3867.82,
        },
        {
            model: "https://huggingface.co/mlc-ai/Qwen3.5-9B-q4f16_1-MLC",
            model_id: "Qwen3.5-9B-q4f16_1-MLC",
            model_lib: modelLibURLPrefix +
                modelVersion +
                "/Qwen3.5-9B-q4f16_1_cs1k-webgpu.wasm",
            vram_required_MB: 6433.01,
        },`;

test('each AI model\'s repo and graphics code are read from WebLLM\'s own list', () => {
  assert.deepEqual(mlcRecord(WEBLLM, 'Qwen3.5-9B-q4f16_1-MLC'), {
    id: 'Qwen3.5-9B-q4f16_1-MLC',
    repo: 'mlc-ai/Qwen3.5-9B-q4f16_1-MLC',
    lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3.5-9B-q4f16_1_cs1k-webgpu.wasm',
  });
  assert.throws(() => mlcRecord(WEBLLM, 'Qwen3.5-27B-q4f16_1-MLC'));
});

test('local.json points the page at this computer, and the public site is unchanged without it', () => {
  const local = readLocal(JSON.parse(JSON.stringify(localJson([mlcRecord(WEBLLM, 'Qwen3.5-4B-q4f16_1-MLC')]))));
  assert.ok(local);
  const models = 'http://localhost:4322/HusbandOutWorld-SoundAlike/models/';
  const list = [
    { model: 'https://huggingface.co/mlc-ai/Qwen3.5-4B-q4f16_1-MLC', model_id: 'Qwen3.5-4B-q4f16_1-MLC', model_lib: 'https://x/a.wasm', vram_required_MB: 3867.82 },
    { model: 'https://huggingface.co/mlc-ai/Qwen3.5-9B-q4f16_1-MLC', model_id: 'Qwen3.5-9B-q4f16_1-MLC', model_lib: 'https://x/b.wasm', vram_required_MB: 6433.01 },
  ];
  const [large, xl] = localModelList(list, local!, models);
  assert.equal(large.model, `${models}hf/mlc-ai/Qwen3.5-4B-q4f16_1-MLC/resolve/main/`);
  assert.equal(large.model_lib, `${models}libs/Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm`);
  assert.equal(large.vram_required_MB, 3867.82, 'the rest of the record stays');
  assert.equal(xl, list[1], 'a model that wasn\'t copied keeps its usual address');
  assert.equal(localHfHost(local!, models), `${models}hf/`);
  assert.equal(readLocal(null), null);
  assert.equal(readLocal('<!doctype html>'), null);
  assert.equal(readLocal({ hf: 'hf/' }), null);
  assert.deepEqual(readLocal({ hf: 'hf/', mlc: { a: { model: 'm/' }, b: { model: 'm/', lib: 'l.wasm' } } })?.mlc, { b: { model: 'm/', lib: 'l.wasm' } });
});

test('only the files the page loads are copied', () => {
  const mlc = ['.gitattributes', 'README.md', 'mlc-chat-config.json', 'tensor-cache.json', 'tokenizer.json', 'params_shard_0.bin'];
  assert.deepEqual(filesToCopy('mlc-ai/Qwen3.5-4B-q4f16_1-MLC', mlc), mlc.slice(1));
  const xenova = ['.gitattributes', 'README.md', 'config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model.onnx', 'onnx/model_quantized.onnx', 'onnx/model_fp16.onnx'];
  assert.deepEqual(filesToCopy('Xenova/all-MiniLM-L6-v2', xenova), ['README.md', 'config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx']);
});
