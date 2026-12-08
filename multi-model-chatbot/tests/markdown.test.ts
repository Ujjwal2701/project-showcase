import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
test('actual Markdown component strips HTML, script URLs and remote images in imported text',async()=>{
 const output = new URL('./.markdown-test.mjs',import.meta.url);
 const source=await readFile(new URL('../src/components/Markdown.tsx',import.meta.url),'utf8');
 await writeFile(output,ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext}}).outputText);
 try {const {default:Markdown}=await import(output.href);const html=renderToStaticMarkup(React.createElement(Markdown,{text:'<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert%281%29)\n\n![tracking](https://example.com/pixel)\n\n**Safe text**'}));assert.ok(!html.includes('<script'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('javascript:'));assert.ok(!html.includes('onerror'));assert.ok(html.includes('<strong>Safe text</strong>'));}finally{await unlink(output);}
});
