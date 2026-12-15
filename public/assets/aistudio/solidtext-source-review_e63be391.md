# SolidText source bundle for code review

Generated from the user-provided SolidText ZIP. Files are reproduced verbatim where present.

## README.md

```md
# SolidText

**Read closely. Think spatially.** SolidText is an offline-first PDF studio for Android phones and tablets. Pull a quote or diagram out of a document, arrange it on an infinite canvas, and jump straight back to the evidence.

[Open the live demo](https://solidtext.sites.tab.bot/). The demo opens into a four-page sample project with two excerpt cards and a connection. Try **Collapse** in the reader or **PDF Links** above the split. Imports and edits stay in browser storage, not on the demo server.

## What you can do

- Keep multiple local PDFs in each project. Switch documents and navigate with page thumbnails, page numbers, or zoom. Drag the split divider on a tablet; pick Document, Split, or Canvas on a phone.
- Select text to add a colored highlight or send an excerpt to the canvas. Use **Clip** to capture a page region. The source chip on a card returns you to the exact PDF area.
- Pan and pinch-zoom the canvas; use **Fit All** to find all your work. Add or edit notes, tag and resize cards, group clusters, or link cards with curved labeled connectors. **PDF Links** overlays live source-to-card threads in split view.
- Open **Collapse** (or pinch vertically inward in the reader) to compare highlights and clips across the active PDF. Tap a passage to return to the full page.
- Use pen, highlighter, and stroke eraser on PDF pages and the canvas. With **Stylus only** on, finger gestures pan or scroll rather than draw. Pressure response depends on the hardware and browser.
- Search text across project PDFs and canvas cards with the Search button or `Ctrl/⌘+K`. Export a Markdown summary, print annotated pages or save them as a PDF through the print dialog, and download/restore a complete JSON project backup.
- Toggle light and dark themes. The original page colors are preserved in the reader and print view.

## Install on Android

1. Open the live demo in Chrome while online. Give it a moment to finish opening and caching the app.
2. Tap Chrome’s **⋮ → Add to Home screen → Install** (some versions show **Install app** directly).
3. Launch SolidText from its home-screen icon. The app, its PDF worker, demo, fonts/maps, and your projects work offline once cached. Installation is not needed for in-browser offline use.

Create backups before clearing browser/site data or switching devices. Browser storage can be reclaimed by Android; a local project is not automatically synced. Encrypted/password-locked PDFs need to be unlocked first. Scanned pages can be clipped and inked; text search and selection require a PDF text layer (there is no OCR). Printed output is annotated raster pages, not an editable PDF annotation layer. Large files can take longer to render or print; import is limited to 100 MB per PDF.

## Develop locally

Requires Node.js 22 or newer and npm.

```sh
npm install
npm run dev
npm run build
npm test
npm run preview
```

For reproducible installs use `npm ci`. Deploy **only `dist/`**, at the root of an HTTPS origin. Dev mode intentionally skips registering the service worker. `npm run build` bundles the local PDF.js worker, stages its character maps and fonts, and generates `sw.js` from the final asset hashes.

For the device smoke suite: run `npx playwright install chromium`, serve `dist/` with `npm run preview`, then `npm run test:e2e`. Override `BASE_URL` and `QA_DIR` to test a specific deployment and write screenshots elsewhere. The sample PDF and icons are committed; building SolidText does not require Python. See `scripts/` for sample-art source.

## Implementation notes

React + TypeScript and Vite drive the UI. PDF.js provides the page renderer and text layer. Dexie stores project metadata and document blobs in separate IndexedDB tables. Page annotations use normalized PDF coordinates; workspace cards and ink use zoom-independent world coordinates. No account, backend, or third-party analytics are required.

The implementation is original. LiquidText informed the read-to-compare workflow; StudyDesk, braiNOTES, Panvas, OpenHepta, GazBoard, and Inklus were reviewed as interaction references for clipping, spatial notes, offline canvas, and pen input. No fork code or LiquidText assets are redistributed. Third-party dependencies keep their own licenses; PDF.js license notices ship with the build. The sample research brief is an illustrative demo, not a report of measured study results.

```

## LICENSE

```text
MIT License

Copyright (c) 2026 SolidText contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

```

## package.json

```json
{
  "name": "solidtext",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite --host 0.0.0.0",
    "build": "tsc --noEmit && vite build && node test/build-cache.mjs",
    "preview": "vite preview --host 0.0.0.0",
    "test": "node --test test/build.test.mjs",
    "test:e2e": "node test/e2e.mjs"
  },
  "engines": {
    "node": ">=22"
  },
  "dependencies": {
    "dexie": "^4.2.1",
    "lucide-react": "^0.468.0",
    "pdfjs-dist": "4.10.38",
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@types/node": "^22.20.8",
    "@types/react": "^18.3.18",
    "@types/react-dom": "^18.3.5",
    "@vitejs/plugin-react": "^4.7.0",
    "autoprefixer": "^10.4.20",
    "playwright": "^1.55.0",
    "postcss": "^8.5.6",
    "tailwindcss": "^3.4.18",
    "typescript": "^5.9.3",
    "vite": "^6.4.1"
  }
}

```

## vite.config.ts

```ts
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { cpSync, createReadStream, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const folder = dirname(fileURLToPath(import.meta.url));
const resources = ['cmaps', 'standard_fonts'] as const;
function localPdfResources(): Plugin {
  return {
    name:'solidtext-local-pdf-resources',
    closeBundle() {
      for (const dir of resources) cpSync(resolve(folder,'node_modules/pdfjs-dist',dir),resolve(folder,'dist',dir),{recursive:true});
      cpSync(resolve(folder,'node_modules/pdfjs-dist/LICENSE'),resolve(folder,'dist/pdfjs-license.txt'));
    },
    configureServer(server) {
      server.middlewares.use((req,res,next)=>{
        const match = req.url?.match(/^\/(cmaps|standard_fonts)\/([\w.-]+\.(?:bcmap|pfb|ttf|txt))$/);
        if (!match || match[2].includes('..')) return next();
        const file=resolve(folder,'node_modules/pdfjs-dist',match[1],match[2]);
        if (!statSync(file,{throwIfNoEntry:false})?.isFile()) return next();
        res.setHeader('content-type','application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
  };
}
export default defineConfig({
  plugins:[react(),localPdfResources()],
  build:{target:'es2022',rollupOptions:{output:{manualChunks(id) {
    if (id.includes('/node_modules/pdfjs-dist/') && !id.includes('?url')) return 'pdf-engine';
    if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-core';
    if (id.includes('/node_modules/dexie/')) return 'local-storage';
  }}}},
});

```

## vite.config.js

[FILE NOT PRESENT IN ZIP]

## src/model.ts

```ts
export type Rect = {x: number; y: number; w: number; h: number}; // PDF coordinates are normalized in the rendered page (top-left origin).
export type Anchor = {docId: string; pageNumber: number; rect: Rect; rects?: Rect[]};
export type Point = {x: number; y: number; p: number};
export type Stroke = {id: string; points: Point[]; color: string; size: number; kind: 'pen'|'marker'}; // PDF points are normalized; PDF stroke size is relative to page width. Canvas uses world coordinates.
export type Tag = 'neutral' | 'yellow' | 'green' | 'blue' | 'pink';
export type Mode = 'select' | 'pen' | 'marker' | 'eraser';
export type Tool = {mode: Mode; color: string; size: number; stylus: boolean};
export type PageInk = {docId: string; pageNumber: number; strokes: Stroke[]};
export type Card = {id: string; kind: 'text'|'image'|'note'; x: number; y: number; width: number; tag: Tag; title: string; text: string; comment?: string; image?: string; source?: Anchor; group?: string};
export type Highlight = {id: string; source: Anchor; text: string; tag: Exclude<Tag,'neutral'>};
export type Link = {id: string; a: string; b: string; label: string};
export type Doc = {id: string; name: string; bytes: Blob; pageCount: number; addedAt: number};
export type Project = { id: string; name: string; updated: number; docs: Doc[]; activeDoc?: string; cards: Card[]; highlights: Highlight[]; links: Link[]; pageInk: PageInk[]; canvasInk: Stroke[] };
export type Focus = {anchor: Anchor; seq: number};
export type CardFocus = {id:string; seq:number};
export type SearchHit = {id:string; title:string; body:string; source?: Anchor; cardId?:string};
export const tagColors = {neutral:'#b1b9ca', yellow:'#f3cb54', green:'#50cba0', blue:'#68a5ff', pink:'#f286b3'} as const;
export const uid = () => crypto.randomUUID();
export const clamp = (x:number, min:number, max:number) => Math.min(max, Math.max(min,x));
export const fullPage = {x:0,y:0,w:1,h:1};

```

## src/storage.ts

```ts
import Dexie, {type Table} from 'dexie';
import { type Doc, type Project, uid } from './model';

type RecordProject = Omit<Project,'docs'> & {docs: Omit<Doc,'bytes'>[]};
type RecordDoc = {id:string; bytes:Blob};
const db = new Dexie('SolidText') as Dexie & {workspaces: Table<RecordProject,string>; documents: Table<RecordDoc,string>};
db.version(1).stores({workspaces:'id,updated',documents:'id'});

export function blankProject(name:string):Project {
  return {id:uid(),name,updated:Date.now(),docs:[],cards:[],highlights:[],links:[],pageInk:[],canvasInk:[]};
}
export async function readProjects():Promise<Project[]> {
  return db.transaction('r',db.workspaces,db.documents,async()=>{
    const workspaces=await db.workspaces.orderBy('updated').reverse().toArray();
    return Promise.all(workspaces.map(async row=>{
      const files=await db.documents.bulkGet(row.docs.map(doc=>doc.id));
      const docs=row.docs.flatMap((doc,i)=>files[i]?[{...doc,bytes:files[i]!.bytes}]:[]);
      return {...row,docs};
    }));
  });
}
export async function saveProject(project:Project, files:Doc[] = [], removeFileIds:string[] = []) {
  const record = {...project, docs:project.docs.map(({bytes,...meta})=>meta)};
  await db.transaction('rw',db.workspaces,db.documents,async()=>{
    if(files.length) await db.documents.bulkPut(files.map(({id,bytes})=>({id,bytes})));
    if(removeFileIds.length) await db.documents.bulkDelete(removeFileIds);
    await db.workspaces.put(record);
  });
}
export async function seedIfEmpty(project:Project) {
  await db.transaction('rw',db.workspaces,db.documents,async()=>{
    if(await db.workspaces.count()) return;
    await saveProject(project,project.docs);
  });
}

```

## src/portability.ts

```ts
import { clamp, type Anchor, type Card, type Doc, type Highlight, type Link, type PageInk, type Project, type Rect, type Stroke, type Tag, tagColors, uid } from './model';

export const MAX_PDF_SIZE = 100 * 1024 * 1024;
export const MAX_BACKUP_SIZE = 250 * 1024 * 1024;

export async function isPdf(blob:Blob) {
  const header = await blob.slice(0,1024).text();
  return header.includes('%PDF-');
}
export function download(content:string,name:string,mime:string) {
  const href=URL.createObjectURL(new Blob([content],{type:mime}));
  const element=document.createElement('a');
  element.href=href; element.download=name; element.click();
  window.setTimeout(()=>URL.revokeObjectURL(href),5000);
}
export function projectFilename(name:string) {
  return name.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'').toLowerCase().slice(0,70)||'solidtext';
}

function compact(value:string) { return value.replace(/\s+/g,' ').trim(); }
export function markdown(p:Project) {
  const out=[`# ${compact(p.name)}`,'','Exported from SolidText. Source page numbers refer to the original PDFs.',''];
  for(const doc of p.docs) {
    const excerpts=p.cards.filter(card=>card.source?.docId===doc.id);
    const highlights=p.highlights.filter(item=>item.source.docId===doc.id);
    out.push(`## ${compact(doc.name)}`,'');
    if(!excerpts.length&&!highlights.length) out.push('_No highlights or clips._','');
    for(const page of [...new Set([...excerpts.map(e=>e.source!.pageNumber),...highlights.map(h=>h.source.pageNumber)])].sort((a,b)=>a-b)) {
      out.push(`### Page ${page}`,'');
      for(const h of highlights.filter(h=>h.source.pageNumber===page)) out.push(`- Highlight (${h.tag}): ${compact(h.text)}`);
      for(const c of excerpts.filter(c=>c.source!.pageNumber===page)) {
        out.push(`- ${c.kind==='image'?'Image clip':'Excerpt'} — ${compact(c.title)||'Untitled'}${c.text?`: ${compact(c.text)}`:''}${c.comment?` (Comment: ${compact(c.comment)})`:''}`);
      }
      out.push('');
    }
  }
  const notes=p.cards.filter(c=>!c.source);
  if(notes.length) {
    out.push('## Workspace notes','');
    notes.forEach(c=>out.push(`### ${compact(c.title)||'Untitled note'}`,'',c.text,''));
  }
  if(p.links.length) {
    out.push('## Connections','');
    const title=(id:string)=>compact(p.cards.find(c=>c.id===id)?.title||'Untitled card');
    p.links.forEach(l=>out.push(`- ${title(l.a)} → ${title(l.b)}${l.label?`: ${compact(l.label)}`:''}`));
  }
  return out.join('\n')+'\n';
}

function encodeDataURL(blob:Blob):Promise<string> {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',',2)[1]);
    reader.onerror=()=>reject(reader.error||new Error('Could not read a PDF.'));
    reader.readAsDataURL(blob);
  });
}
export async function serialize(p:Project) {
  if(p.docs.reduce((total,doc)=>total+doc.bytes.size,0)>180*1024*1024) throw new Error('This project is too large for a JSON backup.');
  const docs=[];
  for(const {bytes,...doc} of p.docs) docs.push({...doc,base64:await encodeDataURL(bytes)});
  const output=JSON.stringify({format:'SolidText',version:1,project:{...p,docs}});
  if(new Blob([output]).size>MAX_BACKUP_SIZE) throw new Error('This project is too large for a JSON backup.');
  return output;
}

type MapValue = Record<string,unknown>;
const obj=(x:unknown):MapValue=>x!==null&&typeof x==='object'&&!Array.isArray(x)?x as MapValue:{};
const array=(x:unknown,max=20000):unknown[]=>Array.isArray(x)?x.slice(0,max):[];
const text=(x:unknown,max=100000)=>typeof x==='string'?x.slice(0,max):'';
const num=(x:unknown,fallback=0)=>typeof x==='number'&&Number.isFinite(x)?x:fallback;
const tag=(x:unknown):Tag=>typeof x==='string'&&Object.hasOwn(tagColors,x)?x as Tag:'neutral';
const boundedPosition=(x:unknown)=>clamp(num(x),-1_000_000,1_000_000);
const cleanColor=(x:unknown)=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x)?x:'#2563eb';
const unit=(x:unknown)=>clamp(num(x),0,1);
const rect=(x:unknown):Rect=>{const o=obj(x);const rx=unit(o.x),ry=unit(o.y);return {x:rx,y:ry,w:clamp(num(o.w),0,1-rx),h:clamp(num(o.h),0,1-ry)};};
function decodeBase64(base64:string):Blob {
  const slices:Uint8Array<ArrayBuffer>[]=[];
  for(let i=0;i<base64.length;i+=32768) slices.push(Uint8Array.from(atob(base64.slice(i,i+32768)),char=>char.charCodeAt(0)));
  return new Blob(slices,{type:'application/pdf'});
}
function readStrokes(value:unknown,normalized=false):Stroke[]{
  return array(value).flatMap(raw=>{
    const s=obj(raw);
    const points=array(s.points).map(entry=>{const point=obj(entry);return {x:normalized?unit(point.x):boundedPosition(point.x),y:normalized?unit(point.y):boundedPosition(point.y),p:unit(point.p)};});
    return points.length?[{id:uid(),points,color:cleanColor(s.color),kind:s.kind==='marker'?'marker':'pen',size:clamp(num(s.size,normalized ? .005 : 4),normalized ? .0002 : .1,normalized ? .1 : 100)}]:[];
  });
}
export async function restore(file:File):Promise<Project> {
  if(file.size>MAX_BACKUP_SIZE) throw new Error('Backup files must be smaller than 250 MB.');
  const raw=obj(JSON.parse(await file.text()));
  if(raw.format!=='SolidText'||raw.version!==1) throw new Error('Choose a SolidText version 1 JSON backup.');
  const p=obj(raw.project);
  if(typeof p.name!=='string'||!Array.isArray(p.docs)||!Array.isArray(p.cards)) throw new Error('This backup is missing project data.');
  const docs:Doc[]=[];
  const docIds=new Map<string,Doc>();
  for(const value of array(p.docs,500)) {
    const d=obj(value); const original=text(d.id,150); const base64=text(d.base64,Math.ceil(MAX_PDF_SIZE/3)*4+16);
    if(!original||docIds.has(original)||!base64) throw new Error('This backup contains an invalid document.');
    const bytes=decodeBase64(base64);
    if(bytes.size>MAX_PDF_SIZE||!(await isPdf(bytes))) throw new Error('This backup contains an unreadable PDF.');
    const doc={id:uid(),name:text(d.name,250)||'Untitled PDF',pageCount:clamp(Math.floor(num(d.pageCount,1)),1,100000),addedAt:num(d.addedAt,Date.now()),bytes};
    docIds.set(original,doc); docs.push(doc);
  }
  const anchor=(value:unknown):Anchor|undefined=>{
    const a=obj(value); const doc=docIds.get(text(a.docId,150));
    if(!doc) return undefined;
    return {docId:doc.id,pageNumber:clamp(Math.floor(num(a.pageNumber,1)),1,doc.pageCount),rect:rect(a.rect),rects:Array.isArray(a.rects)?array(a.rects,1000).map(rect):undefined};
  };
  const cardIds=new Map<string,string>(),groups=new Map<string,string>();
  const cards:Card[]=array(p.cards).flatMap(rawCard=>{
    const c=obj(rawCard); const oldId=text(c.id,150);
    if(!oldId||cardIds.has(oldId)) return [];
    const id=uid();cardIds.set(oldId,id);
    const oldGroup=text(c.group,150);
    if(oldGroup&&!groups.has(oldGroup)) groups.set(oldGroup,uid());
    const image=typeof c.image==='string'&&c.image.length<20*1024*1024&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(c.image)?c.image:undefined;
    return [{id,kind:c.kind==='image'&&image?'image':c.kind==='text'?'text':'note',x:boundedPosition(c.x),y:boundedPosition(c.y),width:clamp(num(c.width,220),128,800),title:text(c.title,250),text:text(c.text),comment:text(c.comment)||undefined,tag:tag(c.tag),source:anchor(c.source),image,group:groups.get(oldGroup)}];
  });
  const highlights:Highlight[]=array(p.highlights).flatMap(value=>{
    const h=obj(value);const source=anchor(h.source);const color=tag(h.tag);
    return source?[{id:uid(),source,text:text(h.text),tag:color==='neutral'?'yellow':color}]:[];
  });
  const links:Link[]=array(p.links).flatMap(value=>{const l=obj(value);const a=cardIds.get(text(l.a,150)),b=cardIds.get(text(l.b,150));return a&&b&&a!==b?[{id:uid(),a,b,label:text(l.label,200)}]:[];});
  const pageInk:PageInk[]=array(p.pageInk).flatMap(value=>{
    const i=obj(value);const doc=docIds.get(text(i.docId,150));
    return doc?[{docId:doc.id,pageNumber:clamp(Math.floor(num(i.pageNumber,1)),1,doc.pageCount),strokes:readStrokes(i.strokes,true)}]:[];
  });
  return {id:uid(),name:`${text(p.name,70)||'Untitled project'} (restored)`,updated:Date.now(),docs,activeDoc:docIds.get(text(p.activeDoc,150))?.id??docs[0]?.id,cards,highlights,links,pageInk,canvasInk:readStrokes(p.canvasInk)};
}

```

## src/workspace-geometry.ts

```ts
import {clamp, type Card, type Point, type Stroke} from './model';

export type XY = {x:number; y:number};
export type View = XY & {z:number};
export const defaultView: View = {x:0, y:0, z:1};
export const widthOf = (card:Card) => clamp(card.width || 220, 164, 520);
export const cardHeight = (card:Card) => card.kind === 'image' ? 220 : 154;
export const worldAt = (view:View, at:XY):XY => ({x:(at.x-view.x)/view.z,y:(at.y-view.y)/view.z});
export const zoomAt = (view:View, next:number, at:XY):View => {
  const z=clamp(next,.14,3), old=worldAt(view,at);
  return {x:at.x-old.x*z,y:at.y-old.y*z,z};
};
export const gap = (a:XY,b:XY) => Math.hypot(a.x-b.x,a.y-b.y);
export const mid = (a:XY,b:XY):XY => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});

export function route(a:Card,b:Card,ah:number,bh:number) {
  const aw=widthOf(a), bw=widthOf(b), ac={x:a.x+aw/2,y:a.y+ah/2},bc={x:b.x+bw/2,y:b.y+bh/2};
  const dx=bc.x-ac.x,dy=bc.y-ac.y;
  const horizontal = Math.abs(dx)-(aw+bw)/2 >= Math.abs(dy)-(ah+bh)/2;
  const d=horizontal ? {x:Math.sign(dx)||1,y:0} : {x:0,y:Math.sign(dy)||1};
  const nudge=(delta:number,extent:number)=>clamp(delta*.13,-extent*.23,extent*.23);
  const s={x:ac.x+d.x*aw/2+(horizontal?0:nudge(dx,aw)),y:ac.y+d.y*ah/2+(horizontal?nudge(dy,ah):0)};
  const t={x:bc.x-d.x*(bw/2+4)-(horizontal?0:nudge(dx,bw)),y:bc.y-d.y*(bh/2+4)-(horizontal?nudge(dy,bh):0)};
  const clearance=(t.x-s.x)*d.x+(t.y-s.y)*d.y;
  const bend=clamp(clearance*.46,4,142), p={x:s.x+d.x*bend,y:s.y+d.y*bend},q={x:t.x-d.x*bend,y:t.y-d.y*bend};
  return {path:`M${s.x} ${s.y} C${p.x} ${p.y} ${q.x} ${q.y} ${t.x} ${t.y}`,center:mid(s,t)};
}

// Test only the moving card's near neighbors; preserve positions of the rest of its cluster.
export function snapTo(moving:Card,others:Card[],height:(c:Card)=>number,zoom:number) {
  const m=height(moving), w=widthOf(moving), limit=clamp(20/zoom,14,42), space=14;
  let best:{x:number;y:number;id:string;distance:number}|undefined;
  for (const c of others) {
    const h=height(c), cw=widthOf(c), ox=moving.x-c.x, oy=moving.y-c.y;
    const candidates:XY[]=[];
    if (oy>-m && oy<h) {
      const y=Math.abs(oy)<limit*1.3 ? c.y : moving.y;
      candidates.push({x:c.x+cw+space,y},{x:c.x-w-space,y});
    }
    if (ox<cw && ox>-w) {
      const x=Math.abs(ox)<limit*1.3 ? c.x : moving.x;
      candidates.push({x,y:c.y+h+space},{x,y:c.y-m-space});
    }
    for(const at of candidates) {
      const distance=gap(moving,at);
      if(distance<=limit&&(!best||distance<best.distance)) best={...at,id:c.id,distance};
    }
  }
  return best;
}

const segmentDistance = (p:XY,a:XY,b:XY) => {
  const dx=b.x-a.x,dy=b.y-a.y,div=dx*dx+dy*dy;
  const t=div ? clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/div,0,1) : 0;
  return Math.hypot(p.x-(a.x+dx*t),p.y-(a.y+dy*t));
};
export const strokeHit = (stroke:Stroke, p:XY, radius:number) => stroke.points.some((a,i,points)=> {
  const b=points[i+1]??a, reach=radius+stroke.size*.7;
  return p.x>=Math.min(a.x,b.x)-reach && p.x<=Math.max(a.x,b.x)+reach &&
    p.y>=Math.min(a.y,b.y)-reach && p.y<=Math.max(a.y,b.y)+reach && segmentDistance(p,a,b)<=reach;
});
const pressure = (pt:Point) => .34+clamp(pt.p,0,1)*1.12;
export function paintStroke(ctx:CanvasRenderingContext2D, stroke:Stroke) {
  const points=stroke.points,first=points[0];
  if(!first) return;
  const marker=stroke.kind==='marker';
  ctx.strokeStyle=ctx.fillStyle=stroke.color;
  ctx.globalAlpha=marker ? .29 : 1;
  ctx.lineCap=ctx.lineJoin='round';
  if(points.length===1) {
    ctx.beginPath(); ctx.arc(first.x,first.y,stroke.size*(marker?1:pressure(first))*.5,0,Math.PI*2); ctx.fill();
  } else if(marker) {
    ctx.lineWidth=stroke.size; ctx.beginPath(); ctx.moveTo(first.x,first.y);
    for(let i=1;i<points.length;i++) ctx.lineTo(points[i].x,points[i].y);
    ctx.stroke();
  } else {
    let a=first;
    for(let i=1;i<points.length;i++) {
      const b=points[i];
      ctx.lineWidth=stroke.size*(pressure(a)+pressure(b))*.5;
      ctx.beginPath(); ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();a=b;
    }
  }
  ctx.globalAlpha=1;
}

```

## src/print.ts

```ts
import { type Project, type Stroke, tagColors } from './model';
import { loadPdf } from './pdf';

type Sheet = {title:string;page:number;url:string};
function paintStrokes(ctx:CanvasRenderingContext2D,strokes:Stroke[],w:number,h:number) {
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  for(const {color,kind,size,points} of strokes){
    ctx.strokeStyle=color;ctx.fillStyle=color;ctx.globalAlpha=kind==='marker'?.29:1;
    if(!points.length) continue;
    if(kind==='marker') {
      ctx.lineWidth=Math.max(1,size*w);
      ctx.beginPath();ctx.moveTo(points[0].x*w,points[0].y*h);
      points.slice(1).forEach(p=>ctx.lineTo(p.x*w,p.y*h));
      if(points.length===1) ctx.lineTo(points[0].x*w+.1,points[0].y*h);
      ctx.stroke();
    } else if(points.length===1){
      ctx.beginPath();ctx.arc(points[0].x*w,points[0].y*h,Math.max(.5,size*w/2),0,Math.PI*2);ctx.fill();
    } else {
      for(let i=1;i<points.length;i++) {
        const a=points[i-1],b=points[i];
        ctx.lineWidth=Math.max(1,size*w*(.36+.98*(a.p+b.p)/2));
        ctx.beginPath();ctx.moveTo(a.x*w,a.y*h);ctx.lineTo(b.x*w,b.y*h);ctx.stroke();
      }
    }
  }
  ctx.restore();
}
export async function generateSheets(project:Project):Promise<Sheet[]> {
  const sheets:Sheet[]=[];
  try {
    for(const doc of project.docs) {
      const pdf=await loadPdf(doc);
      for(let number=1;number<=pdf.numPages;number++) {
        const page=await pdf.getPage(number);
        const natural=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(2.1, 1800/Math.max(natural.width,natural.height))});
        const canvas=document.createElement('canvas');
        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        const ctx=canvas.getContext('2d',{alpha:false});
        if(!ctx) throw new Error('Print canvas is unavailable.');
        await page.render({viewport,canvasContext:ctx,background:'#fff'}).promise;
        ctx.save();ctx.globalCompositeOperation='multiply';ctx.globalAlpha=.46;
        project.highlights.filter(h=>h.source.docId===doc.id&&h.source.pageNumber===number).forEach(h=>{
          ctx.fillStyle=tagColors[h.tag];
          (h.source.rects?.length?h.source.rects:[h.source.rect]).forEach(r=>ctx.fillRect(r.x*viewport.width,r.y*viewport.height,r.w*viewport.width,r.h*viewport.height));
        });
        ctx.restore();
        paintStrokes(ctx,project.pageInk.find(i=>i.docId===doc.id&&i.pageNumber===number)?.strokes||[],viewport.width,viewport.height);
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.91));
        canvas.width=canvas.height=0;
        if(!blob) throw new Error('Could not prepare a page for printing.');
        sheets.push({title:doc.name,page:number,url:URL.createObjectURL(blob)});
      }
    }
    return sheets;
  } catch(error) {
    sheets.forEach(sheet=>URL.revokeObjectURL(sheet.url));
    throw error;
  }
}

```

## src/CanvasPane.tsx

```tsx
import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type PointerEvent as ReactPointer} from 'react';
import {ArrowUpRight, ArrowRight, Check, ChevronRight, CircleHelp, Focus, GripHorizontal, Link2, Link2Off, List, Maximize, Minus, Pencil, Plus, StickyNote, Trash2, Ungroup, Waypoints, X} from 'lucide-react';
import {clamp, tagColors, uid, type Anchor, type Card, type CardFocus, type Link, type Point, type Stroke, type Tag, type Tool} from './model';
import {cardHeight,defaultView,gap,mid,paintStroke,route,snapTo,strokeHit,widthOf,worldAt,zoomAt,type View,type XY} from './workspace-geometry';
import './workspace.css';

type Props={cards:Card[];links:Link[];ink:Stroke[];tool:Tool;focus?:CardFocus;onCards:(cards:Card[])=>void;onLinks:(links:Link[])=>void;onDelete:(cardId:string)=>void;onInk:(strokes:Stroke[])=>void;onJump:(anchor:Anchor)=>void};
type WithComment = Card & {comment?:string};
type Panel={type:'card';id:string;title:string;text:string;comment:string;tag:Tag}|{type:'link';id:string;label:string}|{type:'connections'}|{type:'help'};
type Pending='link'|'group';
type Drag={id:number;type:'move'|'resize';card:Card;moving:Set<string>;start:XY;dx:number;dy:number;snap?:string};
type Gesture=Drag|{id:number;type:'pan';start:XY;view:View;moved:boolean;input:string;blank:boolean}|{id:number;type:'ink';stroke:Stroke}|{id:number;type:'erase';at:XY;removed:Set<string>}|{type:'pinch';distance:number;world:XY;zoom:number};
const tags=Object.keys(tagColors) as Tag[];
const tagName=(tag:Tag)=>tag[0].toUpperCase()+tag.slice(1);
const interactive='button, input, select, textarea, a, [data-workspace-control]';

export default function CanvasPane(props:Props) {
  const {cards,links,ink,tool,focus}=props;
  const viewport=useRef<HTMLDivElement>(null), inkCanvas=useRef<HTMLCanvasElement>(null);
  const [size,setSize]=useState({w:0,h:0}), [view,setView]=useState<View>(defaultView);
  const live=useRef(view), data=useRef(props), latestSize=useRef(size); data.current=props; latestSize.current=size;
  const [draft,setDraft]=useState<Drag>(), [panel,setPanel]=useState<Panel>(), [pending,setPending]=useState<Pending>(), [selected,setSelected]=useState<string>(), [pulse,setPulse]=useState<string>();
  const userPositioned=useRef(false), gesture=useRef<Gesture>(), touches=useRef(new Map<number,XY>()), frame=useRef(0);
  const heights=useRef(new Map<string,number>()), observer=useRef<ResizeObserver>(), [heightVersion,setHeightVersion]=useState(0);
  const lastTap=useRef<{time:number;at:XY}>(), touchNoteAt=useRef(-1000), cardFocusSeq=useRef<number>(), pulseTimer=useRef(0), clickSuppressed=useRef(0);
  const bounds=useRef(new WeakMap<Stroke,{l:number;t:number;r:number;b:number}>());
  const markerId=`ws-arrow-${useId().replace(/[^\w-]/g,'')}`;
  const height=(card:Card)=>heights.current.get(card.id)||cardHeight(card);

  function drawInk() {
    const canvas=inkCanvas.current, element=viewport.current;
    if(!canvas||!element||!element.clientWidth||!element.clientHeight) return;
    const dpr=Math.min(window.devicePixelRatio||1,2), w=Math.round(element.clientWidth*dpr),h=Math.round(element.clientHeight*dpr);
    if(canvas.width!==w) canvas.width=w;
    if(canvas.height!==h) canvas.height=h;
    const context=canvas.getContext('2d');
    if(!context) return;
    context.setTransform(1,0,0,1,0,0);context.clearRect(0,0,w,h);
    const {x,y,z}=live.current;
    context.setTransform(dpr*z,0,0,dpr*z,dpr*x,dpr*y);
    const g=gesture.current;
    for(const stroke of data.current.ink) {
      if(g?.type==='erase'&&g.removed.has(stroke.id)) continue;
      let box=bounds.current.get(stroke);
      if(!box){
        const s=stroke.size; box={l:Infinity,t:Infinity,r:-Infinity,b:-Infinity};
        for(const p of stroke.points){box.l=Math.min(box.l,p.x-s);box.r=Math.max(box.r,p.x+s);box.t=Math.min(box.t,p.y-s);box.b=Math.max(box.b,p.y+s);}
        bounds.current.set(stroke,box);
      }
      if(box.r*z+x>=0&&box.b*z+y>=0&&box.l*z+x<=w/dpr&&box.t*z+y<=h/dpr) paintStroke(context,stroke);
    }
    if(g?.type==='ink') paintStroke(context,g.stroke);
  }
  function requestInk() {
    if(!frame.current) frame.current=requestAnimationFrame(()=>{frame.current=0;drawInk();});
  }
  function position(next:View,manual=true) {
    if(manual) userPositioned.current=true;
    live.current=next;setView(next);requestInk();
  }
  function fit(manual=true) {
    const {w,h}=latestSize.current, saved=data.current;
    if(!w||!h) return;
    let left=Infinity, top=Infinity,right=-Infinity,bottom=-Infinity;
    for(const c of saved.cards) {
      left=Math.min(left,c.x); top=Math.min(top,c.y); right=Math.max(right,c.x+widthOf(c)); bottom=Math.max(bottom,c.y+height(c));
    }
    if(manual||!saved.cards.length) for(const stroke of saved.ink) for(const pt of stroke.points) {
      left=Math.min(left,pt.x-stroke.size);top=Math.min(top,pt.y-stroke.size);right=Math.max(right,pt.x+stroke.size);bottom=Math.max(bottom,pt.y+stroke.size);
    }
    if(!Number.isFinite(left)) {position(defaultView,manual); return;}
    const pad=w<320?17:30;
    const z=clamp(Math.min((w-pad*2)/Math.max(right-left,1),(h-pad*2)/Math.max(bottom-top,1),1),.14,1);
    position({x:(w-(right-left)*z)/2-left*z,y:manual||w<360 ? (h-(bottom-top)*z)/2-top*z : Math.max(pad,Math.min((h-(bottom-top)*z)/2,46))-top*z,z},manual);
  }
  function zoom(next:number,at={x:latestSize.current.w/2,y:latestSize.current.h/2}) { position(zoomAt(live.current,next,at)); }

  useLayoutEffect(()=>{
    const node=viewport.current;
    if(!node) return;
    const read=()=>{const next={w:node.clientWidth,h:node.clientHeight};setSize(old=>old.w===next.w&&old.h===next.h?old:next);requestInk();};
    read();const box=new ResizeObserver(read);box.observe(node);
    observer.current=new ResizeObserver(entries=>{
      let changed=false;
      for(const {target} of entries){const el=target as HTMLElement,id=el.dataset.cardId;
        if(id&&el.offsetHeight&&heights.current.get(id)!==el.offsetHeight){heights.current.set(id,el.offsetHeight);changed=true;}}
      if(changed) setHeightVersion(n=>n+1);
    });
    const wheel=(e:WheelEvent)=>{
      if((e.target as Element).closest('[data-workspace-control]')) return;
      e.preventDefault();
      const r=node.getBoundingClientRect(),v=live.current, unit=e.deltaMode===1?16:e.deltaMode===2?node.clientHeight:1;
      if(e.ctrlKey||e.metaKey) zoom(v.z*Math.exp(-e.deltaY*unit*.0028),{x:e.clientX-r.left,y:e.clientY-r.top});
      else position({x:v.x-e.deltaX*unit,y:v.y-e.deltaY*unit,z:v.z});
    };
    node.addEventListener('wheel',wheel,{passive:false});
    return ()=>{box.disconnect();observer.current?.disconnect();node.removeEventListener('wheel',wheel);cancelAnimationFrame(frame.current);clearTimeout(pulseTimer.current);frame.current=0;};
  },[]);
  useLayoutEffect(()=>{
    const elements=viewport.current?.querySelectorAll('[data-card-id]');
    const ids=new Set(cards.map(c=>c.id));
    for(const id of heights.current.keys()) if(!ids.has(id)) heights.current.delete(id);
    elements?.forEach(el=>observer.current?.observe(el));
    return ()=>elements?.forEach(el=>observer.current?.unobserve(el));
  },[cards]);
  useLayoutEffect(()=>{ if(!userPositioned.current&&size.w&&size.h) fit(false); },[size.w,size.h,cards.length,ink.length,heightVersion]);
  useLayoutEffect(()=>{requestInk();},[ink]);
  useLayoutEffect(()=>{
    if(!focus||cardFocusSeq.current===focus.seq||!size.w||!size.h) return;
    const card=cards.find(c=>c.id===focus.id);
    if(!card) return;
    cardFocusSeq.current=focus.seq;const z=Math.max(live.current.z, Math.min(.8,(size.w-30)/widthOf(card)));
    position({z,x:size.w/2-(card.x+widthOf(card)/2)*z,y:size.h/2-(card.y+height(card)/2)*z});
    setPulse(card.id);clearTimeout(pulseTimer.current);pulseTimer.current=window.setTimeout(()=>setPulse(undefined),1250);
  },[focus,cards,size.w,size.h]);
  useEffect(()=>{ const stop=(e:KeyboardEvent)=>{if(e.key==='Escape'){setPanel(undefined);setPending(undefined);setSelected(undefined);}};window.addEventListener('keydown',stop);return()=>window.removeEventListener('keydown',stop); },[]);

  function addNote(point?:XY) {
    const current=data.current.cards;
    const centered=worldAt(live.current,{x:latestSize.current.w*.5,y:latestSize.current.h*.45});
    let x=point?.x??centered.x-106, y=point?.y??centered.y-38;
    for(let i=0;i<16&&current.some(c=>Math.abs(c.x-x)<30&&Math.abs(c.y-y)<30);i++){x+=22;y+=22;}
    const card:Card={id:uid(),kind:'note',x,y,width:220,tag:'neutral',title:'New note',text:''};
    userPositioned.current=true;
    data.current.onCards([...current,card]); setPending(undefined);setSelected(undefined);openCard(card);
  }
  function openCard(card:WithComment) {
    setPanel({type:'card',id:card.id,title:card.title,text:card.text,comment:card.comment??'',tag:card.tag});
  }
  function paired(id:string) {
    if(!pending) return;
    if(!selected||selected===id) {setSelected(selected===id?undefined:id);return;}
    if(pending==='link') {
      const existing=links.find(l=>l.a===selected&&l.b===id||l.b===selected&&l.a===id);
      if(existing) setPanel({type:'link',id:existing.id,label:existing.label});
      else props.onLinks([...links,{id:uid(),a:selected,b:id,label:''}]);
    } else {
      const first=cards.find(c=>c.id===selected), second=cards.find(c=>c.id===id);
      if(first&&second) {
        const group=second.group??first.group??uid();
        props.onCards(cards.map(c=>c.id===id||c.id===selected||Boolean(first.group&&c.group===first.group)||Boolean(second.group&&c.group===second.group)?{...c,group}:c));
      }
    }
    setPending(undefined);setSelected(undefined);
  }
  function detach(id:string) {
    const current=data.current.cards,group=current.find(c=>c.id===id)?.group;
    if(!group) return;
    const members=current.filter(c=>c.group===group);
    data.current.onCards(current.map(c=>c.id===id||(members.length<=2&&c.group===group)?{...c,group:undefined}:c));
  }
  function local(e:{clientX:number;clientY:number}):XY {
    const r=viewport.current?.getBoundingClientRect();return {x:e.clientX-(r?.left??0),y:e.clientY-(r?.top??0)};
  }
  function useCapture(id:number) {try{viewport.current?.setPointerCapture(id);}catch{/* pointer already ended */}}
  function startDrag(e:ReactPointer,card:Card,type:Drag['type']) {
    if(pending||tool.mode!=='select'||e.button!==0||!e.isPrimary) return;
    e.preventDefault();e.stopPropagation();
    if(e.pointerType==='touch') touches.current.set(e.pointerId,local(e));
    useCapture(e.pointerId); userPositioned.current=true;
    gesture.current={id:e.pointerId,type,card,moving:new Set(type==='move'&&card.group?cards.filter(c=>c.group===card.group).map(c=>c.id):[card.id]),start:local(e),dx:0,dy:0};
  }
  function createPoint(e:{clientX:number;clientY:number;pressure:number;pointerType:string}):Point {
    return {...worldAt(live.current,local(e)),p:e.pointerType==='pen'?e.pressure||.28:.5};
  }
  function start(e:ReactPointer<HTMLDivElement>) {
    if(e.button!==0&&e.button!==1) return;
    const hit=e.target as HTMLElement;
    if(hit.closest(interactive)) return;
    const at=local(e), blank=!hit.closest('[data-card-id]');
    if(e.pointerType==='touch') {
      if(tool.stylus&&(gesture.current?.type==='ink'||gesture.current?.type==='erase')) return;
      touches.current.set(e.pointerId,at);
      const points=[...touches.current.values()];
      if(points.length>=2){e.preventDefault();const [a,b]=points;
        gesture.current={type:'pinch',distance:Math.max(gap(a,b),8),world:worldAt(live.current,mid(a,b)),zoom:live.current.z};
        setDraft(undefined);useCapture(e.pointerId);requestInk();return;
      }
    }
    const fingerPanOnCard=!pending&&tool.mode!=='select'&&tool.stylus&&e.pointerType==='touch';
    if(gesture.current||(!blank&&e.button!==1&&!fingerPanOnCard)) return;
    const active=tool.mode!=='select'&&e.button!==1&&(!tool.stylus||e.pointerType==='pen');
    e.preventDefault();useCapture(e.pointerId);
    if(active&&tool.mode==='eraser') {
      const p=worldAt(live.current,at),removed=new Set(ink.filter(s=>strokeHit(s,p,Math.max(9,tool.size)/live.current.z)).map(s=>s.id));
      gesture.current={type:'erase',id:e.pointerId,removed,at:p};requestInk();
    }else if(active&&(tool.mode==='pen'||tool.mode==='marker')) {
      gesture.current={type:'ink',id:e.pointerId,stroke:{id:uid(),kind:tool.mode,color:tool.color,size:clamp(tool.size,1,50)*(tool.mode==='marker'?1.65:1),points:[createPoint(e)]}};requestInk();
    }else gesture.current={type:'pan',id:e.pointerId,start:at,view:live.current,moved:false,input:e.pointerType,blank};
  }
  function move(e:ReactPointer<HTMLDivElement>) {
    const g=gesture.current;
    if(!g) return;
    const at=local(e);
    if(touches.current.has(e.pointerId)) touches.current.set(e.pointerId,at);
    if(g.type==='pinch') {
      const [a,b]=touches.current.values(); if(!a||!b) return;
      const z=clamp(g.zoom*gap(a,b)/g.distance,.14,3),center=mid(a,b);position({x:center.x-g.world.x*z,y:center.y-g.world.y*z,z});return;
    }
    if(g.id!==e.pointerId) return;
    if(g.type==='pan') {
      const dx=at.x-g.start.x,dy=at.y-g.start.y;
      if(!g.moved&&Math.hypot(dx,dy)<4) return;
      g.moved=true;position({...g.view,x:g.view.x+dx,y:g.view.y+dy});return;
    }
    if(g.type==='move'||g.type==='resize') {
      const dt=gap(at,g.start);if(dt<4&&!g.dx&&!g.dy) return;
      let dx=(at.x-g.start.x)/live.current.z,dy=(at.y-g.start.y)/live.current.z;
      const best=g.type==='move'&&!e.shiftKey?snapTo({...g.card,x:g.card.x+dx,y:g.card.y+dy},cards.filter(c=>!g.moving.has(c.id)),height,live.current.z):undefined;
      if(best){dx=best.x-g.card.x;dy=best.y-g.card.y;}
      g.dx=dx;g.dy=dy;g.snap=best?.id;setDraft({...g});return;
    }
    if(g.type==='ink') {
      const native=e.nativeEvent, series=native.getCoalescedEvents?.()??[];
      for(const event of series.length?series:[native]){
        const p=createPoint(event),prior=g.stroke.points[g.stroke.points.length-1];
        if(gap(p,prior)>.55/live.current.z||Math.abs(p.p-prior.p)>.14) g.stroke.points.push(p);
      }
      requestInk();return;
    }
    if(g.type==='erase') {
      const p=worldAt(live.current,at), max=Math.max(9,tool.size)/live.current.z, n=clamp(Math.ceil(gap(p,g.at)/max),1,24);
      for(let i=1;i<=n;i++){
        const k=i/n, q={x:g.at.x+(p.x-g.at.x)*k,y:g.at.y+(p.y-g.at.y)*k};
        for(const s of ink) if(!g.removed.has(s.id)&&strokeHit(s,q,max)) g.removed.add(s.id);
      }
      g.at=p;requestInk();
    }
  }
  function finish(e:ReactPointer<HTMLDivElement>,cancel=false) {
    const g=gesture.current;touches.current.delete(e.pointerId);
    if(!g) return;
    if(g.type==='pinch') {
      const remaining=[...touches.current.entries()]; if(remaining.length>=2) return;
      gesture.current=remaining.length===1?{type:'pan',id:remaining[0][0],start:remaining[0][1],view:live.current,moved:true,input:'touch',blank:false}:undefined;
      return;
    }
    if(g.id!==e.pointerId) return;
    gesture.current=undefined;
    if(g.type==='move'||g.type==='resize') {
      setDraft(undefined);
      if(!cancel&&(g.dx||g.dy)) {
        clickSuppressed.current=Date.now()+220;
        const match=cards.find(c=>c.id===g.snap), group=match?.group??g.card.group??(match?uid():undefined);
        props.onCards(cards.map(c=>{
          if(g.type==='resize') return c.id===g.card.id?{...c,width:clamp(widthOf(g.card)+g.dx,164,520)}:c;
          if(g.moving.has(c.id)) return {...c,x:c.x+g.dx,y:c.y+g.dy,group};
          return match&&c.id===match.id?{...c,group}:c;
        }));
      }
    }else if(!cancel&&g.type==='ink') {
      userPositioned.current=true;props.onInk([...ink,g.stroke]);
    }else if(!cancel&&g.type==='erase'&&g.removed.size) props.onInk(ink.filter(s=>!g.removed.has(s.id)));
    else if(!cancel&&g.type==='pan'&&!g.moved&&g.input==='touch'&&g.blank&&!pending&&tool.mode==='select') {
      const at=local(e),now=performance.now(),prev=lastTap.current;
      if(prev&&now-prev.time<310&&gap(prev.at,at)<24){lastTap.current=undefined;touchNoteAt.current=now;addNote(worldAt(live.current,at));}
      else lastTap.current={time:now,at};
    }
    requestInk();
  }

  const shown=cards.map(c=>!draft?.moving.has(c.id)?c:draft.type==='resize'?{...c,width:clamp(widthOf(c)+draft.dx,164,520)}:{...c,x:c.x+draft.dx,y:c.y+draft.dy});
  const byId=new Map(shown.map(c=>[c.id,c]));
  const editing=panel?.type==='card'?byId.get(panel.id):undefined;
  const activeLink=panel?.type==='link'?links.find(l=>l.id===panel.id):undefined;
  const setMode=(mode:Pending)=>{setPending(pending===mode?undefined:mode);setSelected(undefined);setPanel(undefined);};
  const grid=(view.z*24<8?48:24)*view.z;
  return <section className="workspace-pane" aria-label="Workspace">
    <div className="ws-toolbar" aria-label="Canvas tools">
      <span className="ws-caption"><span className="ws-caption-dot"/>Canvas</span>
      <div className="ws-action-group">
        <button type="button" className="ws-btn ws-new" title="Add note" aria-label="Add note" onClick={()=>addNote()}><Plus size={15}/><span>Note</span></button>
        <button type="button" className="ws-btn" title="Link cards" aria-label="Link cards" aria-pressed={pending==='link'} onClick={()=>setMode('link')}><Link2 size={16}/></button>
        <button type="button" className="ws-btn" title="Group cards" aria-label="Group cards" aria-pressed={pending==='group'} onClick={()=>setMode('group')}><Waypoints size={16}/></button>
        <button type="button" className="ws-btn ws-connections" title="Manage connections" aria-label="Manage connections" aria-expanded={panel?.type==='connections'||panel?.type==='link'} onClick={()=>setPanel(panel?.type==='connections'||panel?.type==='link'?undefined:{type:'connections'})}><List size={14}/></button>
      </div>
      <div className="ws-action-group ws-zoom">
        <button type="button" className="ws-btn" title="Zoom canvas out" aria-label="Zoom canvas out" onClick={()=>zoom(view.z/1.24)}><Minus size={14}/></button>
        <button type="button" className="ws-btn ws-percent" title="Reset canvas zoom" aria-label="Reset canvas zoom" onClick={()=>zoom(1)}>{Math.round(view.z*100)}%</button>
        <button type="button" className="ws-btn" title="Zoom canvas in" aria-label="Zoom canvas in" onClick={()=>zoom(view.z*1.24)}><Plus size={14}/></button>
        <button type="button" className="ws-btn ws-fit" title="Fit all canvas items" aria-label="Fit all canvas items" onClick={()=>fit()}><Maximize size={14}/></button>
      </div>
    </div>
    <div ref={viewport} className="canvas-viewport" data-tool={tool.mode} style={{backgroundSize:`${grid}px ${grid}px`,backgroundPosition:`${(view.x%grid)-grid/2}px ${(view.y%grid)-grid/2}px`}}
      role="region" aria-label="Infinite canvas" tabIndex={0}
      onKeyDown={e=>{
        if(e.target!==e.currentTarget) return;
        if(e.key==='+'||e.key==='='){e.preventDefault();zoom(view.z*1.24);}
        else if(e.key==='-'){e.preventDefault();zoom(view.z/1.24);}
        else if(e.key==='0'){e.preventDefault();fit();}
        else if(e.key.toLowerCase()==='n'){e.preventDefault();addNote();}
        else if(e.key.startsWith('Arrow')){e.preventDefault();const d=e.shiftKey?95:38;position({...view,x:view.x+(e.key==='ArrowLeft'?d:e.key==='ArrowRight'?-d:0),y:view.y+(e.key==='ArrowUp'?d:e.key==='ArrowDown'?-d:0)});}
      }}
      onPointerDown={start} onPointerMove={move} onPointerUp={e=>finish(e)} onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)}
      onDoubleClick={e=>{if(performance.now()-touchNoteAt.current>440&&!(e.target as HTMLElement).closest(`[data-card-id],${interactive}`)&&tool.mode==='select'&&!pending) addNote(worldAt(live.current,local(e)));}}>
      <canvas ref={inkCanvas} className="ws-ink" aria-hidden="true"/>
      <div className="ws-world" style={{transform:`translate(${view.x}px,${view.y}px) scale(${view.z})`}}>
        <svg className="ws-links" width="1" height="1" aria-label="Card connections">
          <defs><marker id={markerId} viewBox="0 0 10 10" markerWidth="6" markerHeight="6" refX="9" refY="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 L 2.8 5 Z" fill="currentColor"/></marker></defs>
          {links.map(link=>{
            const a=byId.get(link.a),b=byId.get(link.b);if(!a||!b) return null;
            const {path,center}=route(a,b,height(a),height(b)),label=link.label.length>31?`${link.label.slice(0,30)}…`:link.label;
            const half=Math.max(20,label.length*3.4+9), beside=(c:Card)=>center.x+half<c.x||center.x-half>c.x+widthOf(c)||center.y+11<c.y||center.y-11>c.y+height(c);
            return <g key={link.id} className="ws-link" data-workspace-control="" tabIndex={0} role="button" aria-label={`Edit connection: ${a.title} to ${b.title}`} data-active={activeLink?.id===link.id}
              onClick={()=>setPanel({type:'link',id:link.id,label:link.label})}
              onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setPanel({type:'link',id:link.id,label:link.label});}}}>
              <path d={path} className="ws-link-line" markerEnd={`url(#${markerId})`}/><path d={path} className="ws-link-hit"/>
              {label&&beside(a)&&beside(b)&&<g transform={`translate(${center.x} ${center.y})`} className="ws-link-label"><rect x={-half} y={-10} width={half*2} height={20} rx={10}/><text y={1} textAnchor="middle" dominantBaseline="middle">{label}</text></g>}
            </g>;
          })}
        </svg>
        {shown.map(card=>{
          const item=card as WithComment;
          const grouped=Boolean(card.group&&cards.some(c=>c.id!==card.id&&c.group===card.group));
          return <article key={card.id} data-card-id={card.id} aria-label={card.title||'Untitled card'} className="ws-card" tabIndex={0}
            data-tag={card.tag} data-selected={selected===card.id||draft?.snap===card.id} data-pulse={pulse===card.id} data-pending={Boolean(pending)} data-dragging={draft?.moving.has(card.id)||false}
            style={{left:card.x,top:card.y,width:widthOf(card),'--ws-tag':tagColors[card.tag]??tagColors.neutral} as CSSProperties}
            onClick={e=>{if(pending&&Date.now()>clickSuppressed.current&&!(e.target as HTMLElement).closest(interactive)) paired(card.id);}}
            onKeyDown={e=>{if(e.target===e.currentTarget&&e.key==='Enter'){e.preventDefault();if(pending) paired(card.id);else openCard(item);}}}>
            <div className="ws-card-head" onPointerDown={e=>{if(!(e.target as Element).closest(interactive)) startDrag(e,card,'move');}}>
              <span className="ws-card-kind"><i/>{card.kind==='note'?'Note':card.kind==='image'?'Image clip':'Excerpt'}</span>
              <GripHorizontal className="ws-grip" size={15} aria-hidden="true"/>
              <button type="button" data-workspace-control="" className="ws-card-edit" title={`Edit ${card.title}`} aria-label={`Edit ${card.title}`} onClick={()=>pending?paired(card.id):openCard(item)}><Pencil size={13}/></button>
            </div>
            <div className="ws-card-content">
              <h3 onDoubleClick={()=>!pending&&openCard(item)}>{card.title||'Untitled card'}</h3>
              {card.kind==='image'&&card.image&&<img className="ws-card-image" draggable={false} src={card.image} alt={card.title||'Clipped PDF region'}/>}
              {card.kind!=='image'&&<p className={`ws-card-text${card.text?'':' ws-card-placeholder'}`}>{card.text|| (card.kind==='note'?'Add a thought…':'')}</p>}
              {item.comment&&<p className="ws-card-comment">{item.comment}</p>}
            </div>
            <div className="ws-card-foot">
              {card.source?<button type="button" className="ws-source" title={`Jump to source page ${card.source.pageNumber}`} aria-label={`Jump to source page ${card.source.pageNumber}`} onClick={()=>props.onJump(card.source!)}>p. {card.source.pageNumber}<ArrowUpRight size={13}/></button>:<span/>}
              {grouped&&<button type="button" className="ws-detach" title="Detach card from group" aria-label={`Detach ${card.title} from group`} onClick={()=>detach(card.id)}><Ungroup size={13}/></button>}
            </div>
            <div className="ws-resize" title="Drag to resize card" aria-hidden="true" onPointerDown={e=>startDrag(e,card,'resize')}/>
          </article>;
        })}
      </div>
      {!cards.length&&!ink.length&&<div className="ws-empty" aria-hidden="true"><span><StickyNote size={24}/></span><strong>Room for your ideas</strong><p>Pull an excerpt from a PDF, or add a note to start.</p></div>}
      {pending&&<div className="ws-mode-notice" data-workspace-control="" role="status">{pending==='link'?<Link2 size={15}/>:<Waypoints size={15}/>}<span>{selected?'Choose the second card.':'Choose the first card.'}</span><button type="button" aria-label="Cancel card selection" onClick={()=>{setPending(undefined);setSelected(undefined);}}><X size={15}/></button></div>}
      <div className="ws-viewport-meta" data-workspace-control=""><span>{cards.length} {cards.length===1?'card':'cards'}{links.length?` · ${links.length} ${links.length===1?'link':'links'}`:''}</span><button type="button" className="ws-btn" title="Canvas gestures" aria-label="Canvas gestures" aria-expanded={panel?.type==='help'} onClick={()=>setPanel(panel?.type==='help'?undefined:{type:'help'})}><CircleHelp size={15}/></button></div>
      {panel&&<div className="ws-editor" data-workspace-control="" role="region" aria-label={panel.type==='card'?'Edit card':panel.type==='link'?'Edit connection':panel.type==='help'?'Canvas gestures':'Connections'}>
        <header><strong>{panel.type==='card'?'Edit card':panel.type==='link'?'Edit connection':panel.type==='help'?'Canvas gestures':'Connections'}</strong><button type="button" className="ws-btn" title="Close editor" aria-label="Close editor" onClick={()=>setPanel(undefined)}><X size={17}/></button></header>
        {panel.type==='card'&&editing&&<form onSubmit={e=>{e.preventDefault();const updated:WithComment={...editing,title:panel.title.trim()||'Untitled card',text:panel.text,comment:panel.comment.trim()||undefined,tag:panel.tag};props.onCards(cards.map(c=>c.id===editing.id?updated:c));setPanel(undefined);}}>
          <label>Title<input aria-label="Card title" value={panel.title} maxLength={180} onChange={e=>setPanel({...panel,title:e.target.value})}/></label>
          {editing.kind!=='image'&&<label>{editing.kind==='note'?'Note':'Excerpt'}<textarea aria-label={editing.kind==='note'?'Note text':'Excerpt text'} autoFocus={editing.kind==='note'} rows={3} value={panel.text} onChange={e=>setPanel({...panel,text:e.target.value})}/></label>}
          {editing.kind!=='note'&&<label>Comment<textarea rows={2} value={panel.comment} placeholder="Add your own thought…" onChange={e=>setPanel({...panel,comment:e.target.value})}/></label>}
          <div className="ws-swatches" role="group" aria-label="Card color">
            {tags.map(tag=><button type="button" key={tag} title={tagName(tag)} aria-label={`${tagName(tag)} card`} aria-pressed={panel.tag===tag} style={{backgroundColor:tagColors[tag]}} onClick={()=>setPanel({...panel,tag})}>{panel.tag===tag&&<Check size={14}/>}</button>)}
          </div>
          <footer><button type="button" className="ws-btn ws-danger" title="Delete card" aria-label="Delete card" onClick={()=>{props.onDelete(editing.id);setPanel(undefined);}}><Trash2 size={16}/></button>{editing.group&&<button type="button" className="ws-btn" title="Detach from group" aria-label="Detach from group" onClick={()=>detach(editing.id)}><Ungroup size={16}/></button>}<button type="submit" className="ws-save">Save card</button></footer>
        </form>}
        {panel.type==='link'&&activeLink&&<form onSubmit={e=>{e.preventDefault();props.onLinks(links.map(l=>l.id===activeLink.id?{...l,label:panel.label.trim()}:l));setPanel(undefined);}}>
          <p className="ws-endpoints">{byId.get(activeLink.a)?.title}<ArrowRight size={14}/>{byId.get(activeLink.b)?.title}</p>
          <label>Label<input aria-label="Connection label" autoFocus maxLength={100} value={panel.label} placeholder="How are these connected?" onChange={e=>setPanel({...panel,label:e.target.value})}/></label>
          <footer><button type="button" className="ws-btn ws-danger" title="Remove connection" aria-label="Remove connection" onClick={()=>{props.onLinks(links.filter(l=>l.id!==activeLink.id));setPanel(undefined);}}><Link2Off size={16}/></button><button type="submit" className="ws-save">Save link</button></footer>
        </form>}
        {panel.type==='connections'&&<div className="ws-connection-list">{links.length?links.map(l=><button key={l.id} type="button" onClick={()=>setPanel({type:'link',id:l.id,label:l.label})}><Link2 size={15}/><span>{l.label||`${byId.get(l.a)?.title||'Card'} → ${byId.get(l.b)?.title||'Card'}`}</span><ChevronRight size={14}/></button>):<p>No connections yet. Choose Link, then tap two cards.</p>}</div>}
        {panel.type==='help'&&<div className="ws-help"><p>Drag the dotted background to pan. Pinch to zoom, or use Ctrl + scroll.</p><p>Drag a card by its top edge; bring edges together to group. Double-tap blank space to add a note.</p><p><Focus size={14}/> Fit all brings everything back into view.</p></div>}
      </div>}
    </div>
  </section>;
}

```

## src/PdfPane.tsx

```tsx
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowDownToLine, ArrowUpRight, ChevronLeft, ChevronRight, CircleAlert, FileText, FoldVertical, Image as ImageIcon, Minus, PanelLeft, Plus, ScanLine, Scissors, UnfoldVertical, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { clamp, fullPage, tagColors, type Anchor, type Card, type Doc, type Focus, type Highlight, type PageInk, type Stroke, type Tag, type Tool } from './model';
import PdfPage, { raster, type PageMark } from './PdfPage';
import { boundRect, loadPdf, mergeRectRuns, unionRects } from './pdf';
import './pdf.css';

type Color = Exclude<Tag, 'neutral'>;
const COLORS: Color[] = ['yellow', 'green', 'blue', 'pink'];
const COLOR_LABELS: Record<Color, string> = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink' };
const anchorKey = ({pageNumber,rect}:Anchor) => `${pageNumber}:${[rect.x,rect.y,rect.w,rect.h].map(n=>n.toFixed(4)).join(',')}`;

type Props = {
  doc?: Doc; cards: Card[]; highlights: Highlight[]; ink: PageInk[]; tool: Tool; focus?: Focus;
  collapsed: boolean; onCollapse: (next: boolean) => void;
  onHighlight: (source: Anchor, text: string, tag: Color) => void;
  onExcerpt: (source: Anchor, text: string, image?: string) => void;
  onInk: (pageNumber: number, strokes: Stroke[]) => void;
  onJump: (anchor: Anchor) => void; onImport: () => void; onCardFocus: (id: string) => void;
};

type Selected = { anchor: Anchor; text: string };
type Picked = { items: Selected[]; left: number; top: number };
type Comparison = { key: string; anchor: Anchor; tag: Tag; label: string; text: string; image?: string; cardId?: string };

function selectionText(range: Range) {
  const content = range.cloneContents(), chunks: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) chunks.push(node.nodeValue || '');
    else if (node.nodeName === 'BR') chunks.push(' ');
    else node.childNodes.forEach(walk);
  };
  walk(content);
  return chunks.join('').replace(/\s+/g,' ').trim();
}

function Thumb({ pdf, number, selected, onClick }: { pdf: PDFDocumentProxy; number: number; selected: boolean; onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [shown,setShown] = useState(false);
  useEffect(() => {
    if (shown || !button.current) return;
    const observer = new IntersectionObserver(([item]) => { if (item.isIntersecting) { setShown(true); observer.disconnect(); } });
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [shown]);
  useEffect(() => {
    if (!shown) return;
    let stopped = false, task: ReturnType<typeof raster> | undefined;
    void pdf.getPage(number).then(page => {
      if (stopped || !canvas.current) return;
      task = raster(page, canvas.current, 88, 35_000);
      return task.promise;
    }).catch(() => {});
    return () => { stopped = true; task?.cancel(); };
  }, [shown,pdf,number]);
  return <button className="pdf-thumb" ref={button} type="button" aria-label={`Go to page ${number}`} aria-current={selected ? 'page' : undefined} onClick={onClick}>
    <div className="pdf-thumb-picture">{shown && <canvas ref={canvas} aria-hidden="true" />}</div><span>{number}</span>
  </button>;
}

function CompareView({ items, onOpen, onCard, onExpand }: { items: Comparison[]; onOpen: (source: Anchor) => void; onCard: (id:string) => void; onExpand: () => void }) {
  const byPage = new Map<number,Comparison[]>();
  for (const item of items) { const page = item.anchor.pageNumber; byPage.set(page,[...(byPage.get(page) || []),item]); }
  return <div className="pdf-compare" data-collapse-view="true">
    <header className="pdf-compare-intro">
      <span className="pdf-compare-kicker"><FoldVertical size={13} aria-hidden="true" /> FOCUS VIEW</span>
      <h2>Compare passages</h2>
      <p>{items.length ? `${items.length} ${items.length === 1 ? 'passage' : 'passages'} over ${byPage.size} ${byPage.size === 1 ? 'page' : 'pages'}. Tap a passage to see it in context.` : 'Highlights and clippings will gather here, even when they’re pages apart.'}</p>
    </header>
    {items.length === 0 && <button className="btn pdf-empty-action" type="button" onClick={onExpand}><UnfoldVertical size={16} /> Back to reading</button>}
    {[...byPage].map(([number,group]) => <section className="pdf-compare-group" key={number} aria-label={`Passages on page ${number}`}>
      <div className="pdf-compare-page-label">PAGE {number}</div>
      <div className="pdf-compare-cards">{group.map(item => <article key={item.key} className="pdf-compare-card" data-compare-item="true" style={{'--mark':tagColors[item.tag]} as CSSProperties}>
        <button className="pdf-compare-source" type="button" onClick={()=>onOpen(item.anchor)} aria-label={`Open ${item.label.toLowerCase()} on page ${number}`}>
          <span className="pdf-compare-card-top"><span>{item.image && <ImageIcon size={13} />} {item.label}</span><ArrowUpRight size={15} aria-hidden="true" /></span>
          {item.image && <img src={item.image} loading="lazy" alt={`Region clipped from page ${number}`} />}
          {!item.image && <span className="pdf-compare-quote">{item.text}</span>}
        </button>
        {item.cardId && <button className="pdf-compare-card-link" type="button" onClick={()=>onCard(item.cardId!)}>Show on canvas <ArrowUpRight size={12} aria-hidden="true" /></button>}
      </article>)}</div>
    </section>)}
  </div>;
}

export default function PdfPane({doc,cards,highlights,ink,tool,focus,collapsed,onCollapse,onHighlight,onExcerpt,onInk,onJump,onImport,onCardFocus}: Props) {
  const [loaded,setLoaded] = useState<{id:string;blob:Blob;pdf:PDFDocumentProxy;ratio:number}>();
  const [failed,setFailed] = useState<{id:string;blob:Blob;reason:string}>();
  const [retry,setRetry] = useState(0);
  const [zoom,setZoom] = useState(1);
  const [outerWidth,setOuterWidth] = useState(420);
  const [visible,setVisible] = useState(new Set<number>());
  const [current,setCurrent] = useState(1);
  const [pageText,setPageText] = useState('1');
  const [thumbnailOpen,setThumbnailOpen] = useState(false);
  const [clip,setClip] = useState(false);
  const [picked,setPicked] = useState<Picked>();
  const [target,setTarget] = useState<Focus>();
  const [pulse,setPulse] = useState<Focus>();
  const scroll = useRef<HTMLDivElement>(null);
  const thumbList = useRef<HTMLDivElement>(null);
  const pages = useRef(new Map<number,HTMLDivElement>());
  const observer = useRef<IntersectionObserver>();
  const scrollFrame = useRef(0);
  const seq = useRef(0);
  const handled = useRef('');
  const storedPick = useRef<Picked>();
  const previousDoc = useRef('');
  const pdf = loaded && doc && loaded.id === doc.id && loaded.blob === doc.bytes ? loaded.pdf : undefined;
  const error = failed && doc && failed.id === doc.id && failed.blob === doc.bytes ? failed.reason : '';
  const count = pdf?.numPages ?? doc?.pageCount ?? 0;
  const width = Math.round(Math.max(112,outerWidth-28)*zoom);

  const register = useCallback((n:number, node: HTMLDivElement|null) => {
    const previous = pages.current.get(n);
    if (previous && previous !== node) observer.current?.unobserve(previous);
    if (node) { pages.current.set(n,node); observer.current?.observe(node); }
    else pages.current.delete(n);
  }, []);
  function clearSelection() {
    const selection = window.getSelection();
    if (selection?.anchorNode && scroll.current?.contains(selection.anchorNode)) selection.removeAllRanges();
    storedPick.current = undefined; setPicked(undefined);
  }
  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    const measure = () => { if (node.clientWidth) setOuterWidth(node.clientWidth); };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(node);
    return () => resized.disconnect();
  }, []);
  useEffect(() => {
    const id = doc?.id || '';
    if (previousDoc.current !== id) {
      previousDoc.current = id; setThumbnailOpen(false); setClip(false); setCurrent(1); setPageText('1');
      setVisible(new Set()); setPulse(undefined); setTarget(undefined); clearSelection();
      scroll.current?.scrollTo(0,0);
    }
    if (!doc) return;
    let stale = false;
    setFailed(undefined);
    void loadPdf(doc).then(async pdf => {
      const first = await pdf.getPage(1).catch(()=>null);
      if (stale) return;
      const size = first?.getViewport({scale:1});
      setLoaded({id:doc.id,blob:doc.bytes,pdf,ratio:size ? size.height/size.width : 1.294});
    }).catch((reason: unknown) => {
      if (stale) return;
      const password = reason instanceof Error && (reason.name === 'PasswordException' || /password/i.test(reason.message));
      setFailed({id:doc.id,blob:doc.bytes,reason:password ? 'This PDF is password-protected. Import an unlocked copy to read it here.' : 'This file could not be read as a PDF. Try another copy.'});
    });
    return () => { stale = true; };
  }, [doc?.id,doc?.bytes,retry]);

  useLayoutEffect(() => {
    const root = scroll.current;
    if (!root || !pdf || collapsed) return;
    const watch = new IntersectionObserver(entries => setVisible(old => {
      const next = new Set(old);
      for (const entry of entries) {
        const n = Number((entry.target as HTMLElement).dataset.pageNumber);
        if (pages.current.get(n) !== entry.target) continue;
        if (entry.isIntersecting) next.add(n); else next.delete(n);
      }
      return next;
    }), {root,rootMargin:'80% 0px 105% 0px'});
    observer.current = watch;
    pages.current.forEach(node=>watch.observe(node));
    return () => { watch.disconnect(); if (observer.current === watch) observer.current = undefined; };
  }, [pdf,collapsed]);

  function computeCurrent() {
    const root = scroll.current;
    if (!root || collapsed || !count) return;
    const y = root.scrollTop + Math.min(110, root.clientHeight * .26);
    let left=1,right=count;
    while (left < right) {
      const m = Math.floor((left+right)/2), node = pages.current.get(m);
      if (!node) return;
      if (node.offsetTop + node.offsetHeight >= y) right = m; else left=m+1;
    }
    setCurrent(left);
  }
  function scrolled() {
    if (storedPick.current) clearSelection();
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => { scrollFrame.current=0; computeCurrent(); });
  }
  useEffect(()=>()=>cancelAnimationFrame(scrollFrame.current),[]);
  useEffect(()=>setPageText(String(current)),[current]);
  useEffect(()=>{
    if (!thumbnailOpen) return;
    const frame=requestAnimationFrame(()=>thumbList.current?.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest'}));
    return ()=>cancelAnimationFrame(frame);
  },[thumbnailOpen]);

  function queueJump(anchor: Anchor) {
    clearSelection(); setClip(false);
    if (collapsed) onCollapse(false);
    setTarget({anchor,seq:++seq.current});
  }
  function gotoPage(value: number) {
    if (!doc || !count || !Number.isFinite(value)) return;
    const n=clamp(Math.round(value),1,count);
    setPageText(String(n));
    queueJump({docId:doc.id,pageNumber:n,rect:fullPage});
  }
  useEffect(() => {
    if (!focus || focus.anchor.docId !== doc?.id) return;
    const key = `${doc.id}:${focus.seq}`;
    if (handled.current === key) return;
    handled.current = key;
    queueJump(focus.anchor);
  }, [doc?.id,focus]);
  useLayoutEffect(() => {
    if (!target || collapsed || !pdf || doc?.id !== target.anchor.docId) return;
    const root = scroll.current;
    const n = clamp(target.anchor.pageNumber,1,pdf.numPages);
    const node = pages.current.get(n);
    if (!root || !node) return;
    const {rect}=target.anchor;
    const full = rect.h >= .999 && rect.w >= .999;
    let animation=0;
    const place = () => {
      const view = root.getBoundingClientRect(), paper = node.getBoundingClientRect();
      if (view.width === 0 || view.height === 0) return;
      const y = root.scrollTop + paper.top - view.top + (full ? -10 : paper.height*(rect.y+Math.min(rect.h,.08)/2)-root.clientHeight*.36);
      const regionX = paper.left + paper.width*(rect.x+rect.w/2);
      const x = !full && (regionX < view.left+14 || regionX > view.right-14) ? root.scrollLeft + regionX-view.left-root.clientWidth/2 : root.scrollLeft;
      root.scrollTo({top:y,left:x,behavior:'instant' as ScrollBehavior});
      setCurrent(n); if (!full) setPulse(target);
    };
    place();
    const finish = () => { animation=requestAnimationFrame(() => { place(); setTarget(old=>old?.seq===target.seq ? undefined : old); }); };
    const watch = new MutationObserver(() => { if (node.dataset.pageMetric) { watch.disconnect(); finish(); } });
    if (node.dataset.pageMetric) finish();
    else watch.observe(node,{attributes:true,attributeFilter:['data-page-metric']});
    const timeout = window.setTimeout(finish,550);
    return () => { clearTimeout(timeout); cancelAnimationFrame(animation); watch.disconnect(); };
  },[target,pdf,collapsed,doc?.id]);
  useEffect(() => {
    if (!pulse) return;
    const timeout=window.setTimeout(()=>setPulse(undefined),2100);
    return ()=>clearTimeout(timeout);
  },[pulse]);

  useLayoutEffect(()=>{ if (collapsed && scroll.current) scroll.current.scrollTop=0; },[collapsed]);

  function cropZoom(next:number) {
    const root=scroll.current, currentPage=pages.current.get(current);
    const normalized = root && currentPage ? (root.scrollTop-currentPage.offsetTop)/currentPage.offsetHeight : 0;
    clearSelection();
    setZoom(clamp(next,.6,2.8));
    requestAnimationFrame(()=>{ if (root && currentPage) root.scrollTop=currentPage.offsetTop+normalized*currentPage.offsetHeight; });
  }
  function collapse(next:boolean) {
    clearSelection(); setClip(false); setThumbnailOpen(false); onCollapse(next);
    if (!next && doc) setTarget({anchor:{docId:doc.id,pageNumber:current,rect:fullPage},seq:++seq.current});
  }

  useEffect(() => {
    if (collapsed || clip || tool.mode !== 'select' || !doc || !pdf) { clearSelection(); return; }
    let timer=0;
    const scan = () => {
      const root=scroll.current, selection=window.getSelection();
      if (!root || !selection?.rangeCount || selection.isCollapsed || !selection.anchorNode || !selection.focusNode
        || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) {
        if(storedPick.current) { storedPick.current=undefined; setPicked(undefined); }
        return;
      }
      const range=selection.getRangeAt(0), region=range.getBoundingClientRect(), view=root.getBoundingClientRect();
      const items: Selected[] = [];
      for (const layer of root.querySelectorAll<HTMLElement>('.pdf-page .textLayer')) {
        if (!range.intersectsNode(layer)) continue;
        const page=layer.closest<HTMLElement>('.pdf-page')!, bounds=page.getBoundingClientRect();
        if (!(bounds.width && bounds.height)) continue;
        const part=range.cloneRange();
        if (!layer.contains(part.startContainer)) part.setStart(layer,0);
        if (!layer.contains(part.endContainer)) part.setEnd(layer,layer.childNodes.length);
        const text=selectionText(part);
        if (!text || part.collapsed) continue;
        const rects=mergeRectRuns(Array.from(part.getClientRects()).filter(r=>r.width>1 && r.height>1).map(r=>
          boundRect((r.left-bounds.left)/bounds.width,(r.top-bounds.top)/bounds.height,(r.right-bounds.left)/bounds.width,(r.bottom-bounds.top)/bounds.height))
          .filter(r=>r.w>0 && r.h>0));
        if (rects.length) items.push({anchor:{docId:doc.id,pageNumber:Number(page.dataset.pageNumber),rect:unionRects(rects),rects},text});
      }
      const found=items.length ? {items,left:clamp(region.left+region.width/2,144,innerWidth-144),top:Math.max(8,region.top >= view.top+54 ? region.top-49 : Math.min(view.bottom-45,region.bottom+8))} : undefined;
      storedPick.current=found; setPicked(found);
    };
    const schedule = () => { clearTimeout(timer); timer=window.setTimeout(scan,95); };
    document.addEventListener('selectionchange',schedule);
    return () => { document.removeEventListener('selectionchange',schedule); clearTimeout(timer); };
  }, [collapsed,clip,tool.mode,doc?.id,pdf]);
  useEffect(() => {
    const root=scroll.current;
    if (!root || !pdf || clip) return;
    let start:{x:number;y:number}|undefined, fired=false;
    const distance=(touches:TouchList)=>({x:Math.abs(touches[0].clientX-touches[1].clientX),y:Math.abs(touches[0].clientY-touches[1].clientY)});
    const begin=(event:TouchEvent)=>{
      if (event.touches.length === 2 && !root.querySelector('[data-drawing="true"]')) { start=distance(event.touches); fired=false; }
    };
    const move=(event:TouchEvent)=>{
      if (!start || event.touches.length!==2 || start.y<22 || start.y<start.x*.82 || root.querySelector('[data-drawing="true"]')) return;
      const d=distance(event.touches), delta=d.y-start.y;
      if (Math.abs(delta)<Math.max(8,Math.abs(d.x-start.x)*.85) && !fired) return;
      if (event.cancelable) event.preventDefault();
      if (!fired && (collapsed ? delta>Math.max(23,start.y*.24) : delta<-Math.max(22,start.y*.20))) { fired=true; collapse(!collapsed); }
    };
    const end=()=>{start=undefined;fired=false;};
    root.addEventListener('touchstart',begin,{passive:true}); root.addEventListener('touchmove',move,{passive:false});
    root.addEventListener('touchend',end); root.addEventListener('touchcancel',end);
    return ()=>{root.removeEventListener('touchstart',begin);root.removeEventListener('touchmove',move);root.removeEventListener('touchend',end);root.removeEventListener('touchcancel',end);};
  },[pdf,clip,collapsed,current,onCollapse]);
  useEffect(()=>{
    if (!clip && !picked && !thumbnailOpen) return;
    const handle = (event: KeyboardEvent) => { if (event.key==='Escape') { clearSelection(); setClip(false); setThumbnailOpen(false); } };
    document.addEventListener('keydown',handle); return ()=>document.removeEventListener('keydown',handle);
  },[clip,picked,thumbnailOpen]);

  const { marksByPage,comparison } = useMemo(()=>{
    const byPage=new Map<number,PageMark[]>();
    const items:Comparison[]=[];
    const positions=new Map<string,Comparison>();
    const add=(mark:PageMark)=>{const page=mark.anchor.pageNumber; byPage.set(page,[...(byPage.get(page)||[]),mark]);};
    for (const mark of highlights) {
      if (mark.source.docId!==doc?.id) continue;
      add({id:mark.id,anchor:mark.source,tag:mark.tag});
      const row={key:`h-${mark.id}`,anchor:mark.source,tag:mark.tag,label:'Highlight',text:mark.text};
      items.push(row); positions.set(anchorKey(mark.source),row);
    }
    for (const card of cards) {
      if (!card.source || card.source.docId!==doc?.id) continue;
      const match=positions.get(anchorKey(card.source));
      if (match && !match.cardId && !card.image) { match.cardId=card.id; continue; }
      if (!match) add({id:card.id,anchor:card.source,tag:card.tag==='neutral' ? 'blue' : card.tag,excerpt:true});
      items.push({key:`c-${card.id}`,anchor:card.source,tag:card.tag,label:card.image ? 'Region clip' : 'Excerpt',text:card.text || card.title,image:card.image,cardId:card.id});
    }
    items.sort((a,b)=>a.anchor.pageNumber-b.anchor.pageNumber || a.anchor.rect.y-b.anchor.rect.y || a.anchor.rect.x-b.anchor.rect.x);
    return {marksByPage:byPage,comparison:items};
  },[cards,highlights,doc?.id]);
  const inkByPage=useMemo(()=>new Map(ink.filter(item=>item.docId===doc?.id).map(item=>[item.pageNumber,item.strokes])),[ink,doc?.id]);
  const nums=useMemo(()=>Array.from({length:count},(_,i)=>i+1),[count]);

  function saveSelection(tag?: Color) {
    const saved=storedPick.current || picked;
    if (!saved) return;
    for (const item of saved.items) {
      if(tag) onHighlight(item.anchor,item.text,tag);
      else onExcerpt(item.anchor,item.text);
    }
    clearSelection();
  }

  return <section className="pdf-pane" aria-label="PDF reader">
    <div className="pdf-toolbar" aria-label="PDF controls">
      <div className="pdf-control-group pdf-page-tools">
        <button className="icon-btn pdf-control" type="button" title="Page thumbnails" aria-label="Page thumbnails" aria-expanded={thumbnailOpen} disabled={!pdf} onClick={()=>setThumbnailOpen(open=>!open)}><PanelLeft size={17} /></button>
        <button className="icon-btn pdf-control pdf-page-step" type="button" title="Previous page" aria-label="Previous page" disabled={!pdf || current<=1} onClick={()=>gotoPage(current-1)}><ChevronLeft size={16} /></button>
        <form className="pdf-page-count" onSubmit={event=>{event.preventDefault();gotoPage(Number(pageText));}}>
          <input aria-label="Page number" title="Type a page number and press Enter" inputMode="numeric" value={count ? pageText : '—'} disabled={!pdf} onChange={event=>setPageText(event.currentTarget.value.replace(/\D/g,''))} onFocus={event=>event.currentTarget.select()} onBlur={()=>{if(pageText!==String(current))setPageText(String(current));}} />
          <span aria-hidden="true">/</span><span className="pdf-total" aria-label={`${count} pages`}>{count || '—'}</span>
        </form>
        <button className="icon-btn pdf-control pdf-page-step" type="button" title="Next page" aria-label="Next page" disabled={!pdf || current>=count} onClick={()=>gotoPage(current+1)}><ChevronRight size={16} /></button>
      </div>
      <div className="pdf-control-group pdf-zoom-tools" aria-label="PDF Zoom">
        <button className="icon-btn pdf-control" type="button" title="Zoom out PDF" aria-label="Zoom out PDF" disabled={!pdf || collapsed || zoom<=.6} onClick={()=>cropZoom(zoom/1.2)}><Minus size={15} /></button>
        <button className="pdf-zoom-value" type="button" title="Fit PDF to width" aria-label={`Fit PDF to width, current zoom ${Math.round(zoom*100)} percent`} disabled={!pdf || collapsed} onClick={()=>cropZoom(1)}>{Math.round(zoom*100)}%</button>
        <button className="icon-btn pdf-control" type="button" title="Zoom in PDF" aria-label="Zoom in PDF" disabled={!pdf || collapsed || zoom>=2.8} onClick={()=>cropZoom(zoom*1.2)}><Plus size={15} /></button>
      </div>
      <div className="pdf-control-group pdf-reader-actions">
        <button className="pdf-label-control" type="button" title="Clip a region to canvas" aria-label="Clip a region" aria-pressed={clip} disabled={!pdf || collapsed} onClick={()=>{clearSelection();setClip(old=>!old);}}><Scissors size={16} /><span>Clip</span></button>
        <button className="pdf-label-control" type="button" title={collapsed ? 'Expand full pages' : 'Collapse to compare passages'} aria-label={collapsed ? 'Expand' : 'Collapse'} aria-pressed={collapsed} disabled={!pdf} onClick={()=>collapse(!collapsed)}>{collapsed ? <UnfoldVertical size={16}/> : <FoldVertical size={16}/>}<span>{collapsed ? 'Expand' : 'Collapse'}</span></button>
      </div>
    </div>
    <div className="pdf-body">
      <div className={`pdf-scroll${collapsed ? ' is-collapsed' : ''}`} ref={scroll} onScroll={scrolled}>
        {!doc ? <div className="pdf-empty"><span className="pdf-empty-icon"><FileText size={25} /></span><h2>Start with a PDF</h2><p>Bring in a document to read, mark up, or pull ideas onto your canvas.</p><button className="btn pdf-empty-action" type="button" onClick={onImport}><ArrowDownToLine size={16}/> Import PDF</button></div>
          : error ? <div className="pdf-empty" role="alert"><span className="pdf-empty-icon"><CircleAlert size={23} /></span><h2>Can’t open this PDF</h2><p>{error}</p><div className="pdf-empty-buttons"><button className="btn pdf-empty-action" type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button><button className="btn" type="button" onClick={onImport}>Import another</button></div></div>
          : !pdf ? <div className="pdf-empty" role="status"><span className="pdf-empty-icon"><ScanLine size={23} /></span><h2>Opening PDF…</h2><p>{doc.name}</p></div>
          : collapsed ? <CompareView items={comparison} onExpand={()=>collapse(false)} onCard={onCardFocus} onOpen={anchor=>{queueJump(anchor);onJump(anchor);}} />
          : <div className="pdf-stack" key={doc.id}>{nums.map(n=><PdfPage key={n} pdf={pdf} docId={doc.id} pageNumber={n} defaultRatio={loaded!.ratio} width={width}
            active={visible.has(n) || (visible.size===0 && n<=2) || target?.anchor.pageNumber===n || pulse?.anchor.pageNumber===n} register={register}
            marks={marksByPage.get(n)} strokes={inkByPage.get(n)} pulse={pulse?.anchor.pageNumber===n ? pulse : undefined}
            clip={clip} tool={tool} onInk={onInk} onExcerpt={(anchor,text,image)=>{onExcerpt(anchor,text,image);setClip(false);}} />)}</div>}
      </div>
      {clip && <div className="pdf-mode-hint" role="status"><Scissors size={14} aria-hidden="true"/><span>Drag around an area to clip it</span><button type="button" aria-label="Cancel clip" onClick={()=>setClip(false)}><X size={14}/></button></div>}
      {thumbnailOpen && pdf && <><button className="pdf-drawer-dismiss" type="button" aria-label="Close page thumbnails" onClick={()=>setThumbnailOpen(false)} /><aside className="pdf-thumbnails" aria-label="Page thumbnails drawer"><header><span>Pages</span><button className="icon-btn" type="button" aria-label="Close thumbnails" onClick={()=>setThumbnailOpen(false)}><X size={15}/></button></header><div ref={thumbList} className="pdf-thumbs-scroll">{nums.map(n=><Thumb key={n} pdf={pdf} number={n} selected={current===n} onClick={()=>{gotoPage(n);setThumbnailOpen(false);}}/>)}</div></aside></>}
    </div>
    {picked && <div className="pdf-selection-toolbar" role="toolbar" aria-label="PDF text selection actions" style={{left:picked.left,top:picked.top}} onPointerDown={event=>event.preventDefault()}>
      {COLORS.map(tag=><button key={tag} type="button" className="pdf-selection-color" style={{'--swatch':tagColors[tag]} as CSSProperties} aria-label={`Highlight ${COLOR_LABELS[tag]}`} title={`Highlight ${COLOR_LABELS[tag]}`} onClick={()=>saveSelection(tag)}><span/></button>)}
      <span className="pdf-selection-cut" aria-hidden="true"/>
      <button className="pdf-selection-send" type="button" onClick={()=>saveSelection()}><ArrowUpRight size={15} aria-hidden="true" /> Send to canvas</button>
    </div>}
  </section>;
}

```

## src/PdfPage.tsx

```tsx
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import { boundRect } from './pdf';
import { clamp, tagColors, uid, type Anchor, type Point, type Rect, type Stroke, type Tag, type Tool } from './model';

export type PageMark = { id: string; anchor: Anchor; tag: Tag; excerpt?: boolean };
const EMPTY: Stroke[] = [];
const fullRects = (anchor: Anchor) => anchor.rects?.length ? anchor.rects : [anchor.rect];
export const rectStyle = ({ x,y,w,h }: Rect): CSSProperties => ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });

export function raster(page: PDFPageProxy, canvas: HTMLCanvasElement, width: number, maxPixels = 5_000_000) {
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / original.width });
  const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(maxPixels / (viewport.width * viewport.height)));
  canvas.width = Math.max(1, Math.round(viewport.width * dpr));
  canvas.height = Math.max(1, Math.round(viewport.height * dpr));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas rendering is not available in this browser.');
  return page.render({ canvasContext: ctx, viewport, transform: [canvas.width / viewport.width,0,0,canvas.height / viewport.height,0,0] });
}

function inkShape(stroke: Stroke, w: number, h: number) {
  const points = stroke.points, scale = stroke.size * w / 2;
  if (!points.length) return '';
  const radius = (p: Point) => Math.max(.26, scale * (stroke.kind === 'marker' ? .90 + p.p * .23 : .39 + p.p * 1.12));
  const dot = (p: Point) => {
    const x = p.x * w, y = p.y * h, r = radius(p);
    return `M${(x-r).toFixed(2)},${y.toFixed(2)}a${r.toFixed(2)},${r.toFixed(2)} 0 1 0 ${(2*r).toFixed(2)},0a${r.toFixed(2)},${r.toFixed(2)} 0 1 0 ${(-2*r).toFixed(2)},0Z`;
  };
  if (points.length === 1) return dot(points[0]);
  const first: string[] = [], second: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], prev = points[Math.max(0,i-1)], next = points[Math.min(points.length-1,i+1)];
    const dx = (next.x-prev.x)*w, dy = (next.y-prev.y)*h, len = Math.hypot(dx,dy) || 1;
    const r = radius(p), x = p.x*w, y = p.y*h;
    first.push(`${(x-dy*r/len).toFixed(2)},${(y+dx*r/len).toFixed(2)}`);
    second.push(`${(x+dy*r/len).toFixed(2)},${(y-dx*r/len).toFixed(2)}`);
  }
  return `M${first.join('L')}L${second.reverse().join('L')}Z`;
}
function InkShape({stroke, width, height}: {stroke: Stroke; width: number; height: number}) {
  const first = stroke.points[0], last = stroke.points.at(-1);
  const r = (p:Point) => Math.max(.26, stroke.size*width/2 * (stroke.kind === 'marker' ? .9 + p.p*.23 : .39 + p.p*1.12));
  return <g fill={stroke.color} opacity={stroke.kind === 'marker' ? .31 : 1}>
    {stroke.points.length > 1 && <path d={inkShape(stroke, width, height)} />}
    {first && <circle cx={first.x*width} cy={first.y*height} r={r(first)} />}
    {last && last !== first && <circle cx={last.x*width} cy={last.y*height} r={r(last)} />}
  </g>;
}
function nearStroke(stroke: Stroke, p: Point, width: number, height: number, eraser: number) {
  const radius = Math.max(8, eraser * 1.4) + stroke.size * width / 2;
  return stroke.points.some((end,i) => {
    const start = stroke.points[Math.max(i-1,0)];
    const dx = (end.x-start.x)*width, dy = (end.y-start.y)*height;
    const x = (p.x-start.x)*width, y = (p.y-start.y)*height;
    const t = clamp((dx*x + dy*y) / (dx*dx + dy*dy || 1),0,1);
    return Math.hypot(x-t*dx,y-t*dy) <= radius;
  });
}

type Gesture = { pointer: number; bounds: DOMRect; kind: 'clip'; origin: Point; last: Point }
  | { pointer: number; bounds: DOMRect; kind: 'ink'; stroke: Stroke }
  | { pointer: number; bounds: DOMRect; kind: 'eraser'; erased: Set<string>; last: Point };

type Props = {
  pdf: PDFDocumentProxy; docId: string; pageNumber: number; width: number; defaultRatio: number;
  active: boolean; register: (number: number, node: HTMLDivElement | null) => void;
  marks?: PageMark[]; strokes?: Stroke[]; pulse?: { seq: number; anchor: Anchor };
  clip: boolean; tool: Tool; onExcerpt: (anchor: Anchor, text: string, image?: string) => void;
  onInk: (page: number, strokes: Stroke[]) => void;
};

export default function PdfPage({pdf,docId,pageNumber,width,defaultRatio,active,register,marks,strokes = EMPTY,pulse,clip,tool,onExcerpt,onInk}: Props) {
  const [page, setPage] = useState<PDFPageProxy>();
  const [rendered, setRendered] = useState(false);
  const [error, setError] = useState('');
  const [clipRect, setClipRect] = useState<Rect>();
  const [draft, setDraft] = useState<Stroke>();
  const [erased, setErased] = useState<Set<string>>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>();
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const clipOn = clip && rendered && !error;
  const drawing = !clip && tool.mode !== 'select';
  const reference = (node: HTMLDivElement | null) => { nodeRef.current = node; register(pageNumber,node); };
  // Callback refs must stay stable while the reader tracks visible pages.
  const stableRef = useRef(reference);
  const original = page?.getViewport({ scale: 1 });
  const height = width * (original ? original.height / original.width : defaultRatio);

  useEffect(() => {
    if (!active || page) return;
    let stale = false;
    void pdf.getPage(pageNumber).then(result => { if (!stale) setPage(result); }, () => { if (!stale) setError('This page could not be opened.'); });
    return () => { stale = true; };
  }, [active, page, pageNumber, pdf]);

  useEffect(() => {
    const canvas = canvasRef.current, layer = layerRef.current;
    if (!active || !page || !canvas || !layer) return;
    let stale = false;
    setError(''); setRendered(false);
    const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
    layer.replaceChildren();
    layer.style.setProperty('--scale-factor', String(viewport.scale * viewport.userUnit));
    const text = new TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
    let rendering: ReturnType<typeof raster> | undefined;
    try {
      rendering = raster(page, canvas, width);
      void rendering.promise.then(() => { if (!stale) setRendered(true); }, () => { if (!stale) setError('Could not render this page.'); });
      void text.render().catch(() => { if (!stale) layer.replaceChildren(); });
    } catch {
      setError('Could not render this page.');
    }
    return () => { stale = true; rendering?.cancel(); text.cancel(); };
  }, [active, page, width]);

  useEffect(() => {
    gesture.current = undefined;
    if (nodeRef.current) delete nodeRef.current.dataset.drawing;
    setClipRect(undefined); setDraft(undefined); setErased(undefined);
  }, [clip, tool.mode, tool.stylus]);

  const point = (event: Pick<PointerEvent,'clientX'|'clientY'|'pointerType'|'pressure'>, bounds: DOMRect): Point => ({
    x: clamp((event.clientX-bounds.left)/bounds.width,0,1), y: clamp((event.clientY-bounds.top)/bounds.height,0,1),
    p: event.pointerType === 'pen' ? clamp(event.pressure || .15,.06,1) : (event.pressure || .5),
  });
  function down(event: ReactPointerEvent<HTMLDivElement>) {
    if (gesture.current || (!clipOn && (!drawing || (tool.stylus && event.pointerType !== 'pen'))) || event.button !== 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const p = point(event.nativeEvent,bounds);
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const base = { pointer: event.pointerId, bounds };
    event.currentTarget.dataset.drawing = 'true';
    if (clipOn) {
      gesture.current = {...base,kind:'clip',origin:p,last:p}; setClipRect(boundRect(p.x,p.y,p.x,p.y));
    } else if (tool.mode === 'eraser') {
      const hidden = new Set(strokes.filter(s => nearStroke(s,p,bounds.width,bounds.height,tool.size)).map(s => s.id));
      gesture.current = {...base,kind:'eraser',erased:hidden,last:p}; setErased(hidden);
    } else {
      const stroke: Stroke = { id:uid(),points:[p],color:tool.color,kind:tool.mode === 'marker' ? 'marker' : 'pen',size: Math.max(1,tool.size)/bounds.width };
      gesture.current = {...base,kind:'ink',stroke}; setDraft(stroke);
    }
  }
  function move(event: ReactPointerEvent<HTMLDivElement>, final = false) {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    if (event.cancelable) event.preventDefault();
    const coalesced = final ? [] : event.nativeEvent.getCoalescedEvents?.() ?? [];
    const samples = coalesced.length ? coalesced : [event.nativeEvent];
    const p = point(samples[samples.length-1], g.bounds);
    if (g.kind === 'clip') {
      g.last = p; setClipRect(boundRect(g.origin.x,g.origin.y,p.x,p.y));
    } else if (g.kind === 'eraser') {
      const previous = g.last;
      const spacing = Math.max(4,tool.size);
      const n = Math.min(90,Math.max(1,Math.ceil(Math.hypot((p.x-previous.x)*g.bounds.width,(p.y-previous.y)*g.bounds.height)/spacing)));
      for (const s of strokes) {
        if (g.erased.has(s.id)) continue;
        for (let i=1; i<=n; i++) {
          const t=i/n, sample={x:previous.x+(p.x-previous.x)*t,y:previous.y+(p.y-previous.y)*t,p:p.p};
          if (nearStroke(s,sample,g.bounds.width,g.bounds.height,tool.size)) { g.erased.add(s.id); break; }
        }
      }
      g.last = p; setErased(new Set(g.erased));
    } else {
      const list = g.stroke.points;
      for (const sample of samples) {
        const next = point(sample,g.bounds), last = list[list.length-1];
        if (Math.hypot((next.x-last.x)*g.bounds.width,(next.y-last.y)*g.bounds.height) > .65) list.push(next);
      }
      setDraft({...g.stroke,points:[...list]});
    }
  }
  function done(event: ReactPointerEvent<HTMLDivElement>, cancel = false) {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    if (!cancel) move(event,true);
    gesture.current = undefined;
    delete event.currentTarget.dataset.drawing;
    setClipRect(undefined); setDraft(undefined); setErased(undefined);
    if (cancel) return;
    if (g.kind === 'ink') { onInk(pageNumber,[...strokes,g.stroke]); return; }
    if (g.kind === 'eraser') { if (g.erased.size) onInk(pageNumber,strokes.filter(s => !g.erased.has(s.id))); return; }
    const canvas = canvasRef.current;
    const rect = boundRect(g.origin.x,g.origin.y,g.last.x,g.last.y);
    if (!canvas || rect.w*g.bounds.width < 8 || rect.h*g.bounds.height < 8) return;
    const left = rect.x*canvas.width, top = rect.y*canvas.height, sw=rect.w*canvas.width, sh=rect.h*canvas.height;
    const factor = Math.min(1,1500/Math.max(sw,sh));
    const result = document.createElement('canvas');
    result.width = Math.max(1,Math.round(sw*factor)); result.height = Math.max(1,Math.round(sh*factor));
    const ctx = result.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(canvas,left,top,sw,sh,0,0,result.width,result.height);
    onExcerpt({docId,pageNumber,rect},`Region from page ${pageNumber}`,result.toDataURL('image/png'));
  }

  return <div ref={stableRef.current} className={`pdf-page${clipOn ? ' pdf-page-clip' : ''}${drawing ? ' pdf-page-draw' : ''}${drawing && !tool.stylus ? ' pdf-page-touch-ink' : ''}`}
    data-page-number={pageNumber} data-page-metric={page ? 'ready' : undefined} data-pdf-page-ready={active && rendered ? 'true' : undefined}
    style={{width,height}} aria-label={`PDF page ${pageNumber}`}
    onPointerDown={down} onPointerMove={moveEvent => move(moveEvent)} onPointerUp={event => done(event)}
    onPointerCancel={event => done(event,true)} onLostPointerCapture={event => done(event,true)}>
    {active && page && <>
      <canvas ref={canvasRef} className="pdf-raster" aria-hidden="true" />
      <div className="pdf-mark-layer" aria-hidden="true">{marks?.flatMap(mark => fullRects(mark.anchor).map((r,i) =>
        <span key={`${mark.id}-${i}`} className={`pdf-mark${mark.excerpt ? ' pdf-mark-excerpt' : ''}`} style={{...rectStyle(r),'--mark':tagColors[mark.tag]} as CSSProperties} />))}</div>
      <div ref={layerRef} className="textLayer" />
      {(strokes.length > 0 || draft) && <svg className="pdf-ink-layer" aria-hidden="true" viewBox={`0 0 ${width} ${height}`}>
        {strokes.filter(s=>!erased?.has(s.id)).map(s => <InkShape key={s.id} stroke={s} width={width} height={height} />)}
        {draft && <InkShape stroke={draft} width={width} height={height} />}
      </svg>}
      {clipRect && <div className="pdf-clip-box" style={rectStyle(clipRect)} aria-hidden="true" />}
      {pulse && fullRects(pulse.anchor).map((r,i) => <div key={`${pulse.seq}-${i}`} className="pdf-anchor-pulse" style={rectStyle(r)} aria-hidden="true" />)}
    </>}
    {active && error && <div className="pdf-page-status" role="status">{error}</div>}
    {active && !error && !rendered && <div className="pdf-page-status" aria-hidden="true">Rendering page {pageNumber}…</div>}
  </div>;
}

```

## src/InkThreads.tsx

```tsx
import { useLayoutEffect, useState, type RefObject } from 'react';
import { type Card, tagColors } from './model';

type Thread = {id:string; x1:number; y1:number; x2:number; y2:number; vertical:boolean; color:string};
export function InkThreads({frame,cards,docId,visible,onSource,onCard}:{frame:RefObject<HTMLDivElement>;cards:Card[];docId?:string;visible:boolean;onSource:(id:string)=>void;onCard:(id:string)=>void;}) {
  const [threads,setThreads]=useState<Thread[]>([]);
  useLayoutEffect(()=>{
    const el=frame.current;
    if(!visible||!el) { setThreads([]); return; }
    let raf=0,previous='';
    const read=()=>{
      raf=0;
      const pdf=el.querySelector('.pdf-scroll'),canvas=el.querySelector('.canvas-viewport');
      if(!pdf||!canvas) {setThreads(old=>old.length?[]:old);return;}
      const a=pdf.getBoundingClientRect(),b=canvas.getBoundingClientRect(),base=el.getBoundingClientRect();
      const vertical=b.top>=a.bottom-2;
      const round=(n:number)=>Math.round(n*2)/2;
      const next=cards.flatMap(card=>{
        if(!card.source||card.source.docId!==docId) return [];
        const page=pdf.querySelector(`[data-page-number="${card.source.pageNumber}"]`);
        const tile=canvas.querySelector(`[data-card-id="${CSS.escape(card.id)}"]`);
        if(!page||!tile) return [];
        const p=page.getBoundingClientRect(),q=tile.getBoundingClientRect(),r=card.source.rect;
        const ax=p.left+(r.x+r.w)*p.width,ay=p.top+(r.y+r.h/2)*p.height;
        const bx=q.left+2,by=q.top+Math.min(35,q.height*.4);
        if(!p.width||!q.width||ax<a.left+3||ax>a.right-3||ay<a.top+4||ay>a.bottom-4||bx<b.left+3||bx>b.right-3||by<b.top+4||by>b.bottom-4) return [];
        return [{id:card.id,x1:round(ax-base.left),y1:round(ay-base.top),x2:round(bx-base.left),y2:round(by-base.top),vertical,color:card.tag==='neutral'?'#6c83ef':tagColors[card.tag]}];
      });
      const key=JSON.stringify(next);
      if(key!==previous){previous=key;setThreads(next);}
    };
    const schedule=()=>{if(!raf) raf=requestAnimationFrame(read);};
    const edits=new MutationObserver(records=>{if(records.some(entry=>!(entry.target instanceof Element)||!entry.target.closest('.ink-threads'))) schedule();});
    edits.observe(el,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','transform']});
    const size=new ResizeObserver(schedule); size.observe(el);
    el.addEventListener('scroll',schedule,true); window.addEventListener('resize',schedule);
    schedule();
    return ()=>{cancelAnimationFrame(raf);edits.disconnect();size.disconnect();el.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);};
  },[cards,docId,frame,visible]);
  if(!visible||!threads.length) return null;
  return <svg className="ink-threads" aria-label="Live PDF InkLinks">
    {threads.map(t=>{
      const delta=t.vertical?Math.max(45,Math.abs(t.y2-t.y1)*.4):Math.max(45,Math.abs(t.x2-t.x1)*.42);
      const curve=t.vertical?`M ${t.x1} ${t.y1} C ${t.x1} ${t.y1+delta}, ${t.x2} ${t.y2-delta}, ${t.x2} ${t.y2}`:`M ${t.x1} ${t.y1} C ${t.x1+delta} ${t.y1}, ${t.x2-delta} ${t.y2}, ${t.x2} ${t.y2}`;
      const title=cards.find(c=>c.id===t.id)?.title||'excerpt';
      return <g key={t.id} data-ink-thread={t.id} style={{color:t.color}}>
        <path d={curve} className="ink-under"/><path d={curve} className="ink-line"/>
        <g role="button" tabIndex={0} aria-label={`Focus canvas card: ${title}`} className="ink-target" onClick={()=>onCard(t.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onCard(t.id);}}}>
          <circle cx={t.x1} cy={t.y1} r={12} className="ink-hit"/><circle cx={t.x1} cy={t.y1} r={4.5} className="ink-dot"/>
        </g>
        <g role="button" tabIndex={0} aria-label={`Jump to PDF source: ${title}`} className="ink-target" onClick={()=>onSource(t.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSource(t.id);}}}>
          <circle cx={t.x2} cy={t.y2} r={12} className="ink-hit"/><circle cx={t.x2} cy={t.y2} r={4.5} className="ink-dot"/>
        </g>
      </g>;
    })}
  </svg>;
}

```

## src/App.tsx

```tsx
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { ArrowDownToLine, BookOpen, Check, ChevronDown, CloudOff, Download, Ellipsis, Eraser, FileText, FolderOpen, Highlighter, LayoutPanelLeft, Link2, Moon, MousePointer2, PanelsTopLeft, PenTool, Plus, Printer, Search, ShieldCheck, Sun, Trash2, Unplug, Upload, X } from 'lucide-react';
import CanvasPane from './CanvasPane';
import PdfPane from './PdfPane';
import { InkThreads } from './InkThreads';
import { ProjectSearch } from './ProjectSearch';
import { blankProject, readProjects, saveProject, seedIfEmpty } from './storage';
import { starterProject } from './sample';
import { loadPdf } from './pdf';
import { download, isPdf, markdown, MAX_PDF_SIZE, projectFilename, restore, serialize } from './portability';
import { generateSheets } from './print';
import { clamp, type Anchor, type Card, type CardFocus, type Doc, type Focus, type Highlight, type Mode, type Project, type SearchHit, type Tool, uid } from './model';

type View='document'|'split'|'canvas';
type Modal='projects'|'search'|'export'|'remove'|undefined;
const LAST='solidtext-project';
const THEME='solidtext-theme';
const SPLIT='solidtext-split';
const LAST_LINKS='solidtext-inklinks';
const initialTool:Tool={mode:'select',color:'#2563eb',size:3,stylus:false};
const modes = [{id:'select',title:'Select / pan',label:'Select',icon:MousePointer2},{id:'pen',title:'Pen',label:'Pen',icon:PenTool},{id:'marker',title:'Highlighter',label:'Highlight',icon:Highlighter},{id:'eraser',title:'Eraser',label:'Erase',icon:Eraser}] as const;
function phoneLayout(){return matchMedia('(max-width: 767px)').matches;}
function getPref(key:string){try{return localStorage.getItem(key);}catch{return null;}}
function pref(key:string,value:string){try{localStorage.setItem(key,value);}catch{/* privately restricted storage */}}
function errMessage(err:unknown){return err instanceof Error?err.message:'Try again or choose another file.';}

function Dialog({label,onClose,children}:{label:string;onClose:()=>void;children:ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{const el=dialog.current;el?.showModal();return ()=>{el?.close();};},[]);
  return <dialog ref={dialog} aria-label={label} className="dialog" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget) onClose();}}><div className="dialog-content">{children}</div></dialog>;
}

export default function App() {
  const [all,setAll]=useState<Project[]>([]);
  const allRef=useRef<Project[]>([]);
  const [projectId,setProjectId]=useState<string>();
  const [failure,setFailure]=useState('');
  const [saveError,setSaveError]=useState(false);
  const [ready,setReady]=useState(false);
  const [theme,setTheme]=useState(()=>getPref(THEME)==='dark'?'dark':'light');
  const [view,setView]=useState<View>(()=>phoneLayout()?'document':'split');
  const [split,setSplit]=useState(()=>clamp(Number(getPref(SPLIT))||52,32,68));
  const [collapsed,setCollapsed]=useState(false);
  const [showLinks,setShowLinks]=useState(()=>getPref(LAST_LINKS)==='true');
  const [tool,setTool]=useState<Tool>(initialTool);
  const [modal,setModal]=useState<Modal>();
  const [name,setName]=useState('');
  const [newName,setNewName]=useState('');
  const [hint,setHint]=useState('');
  const [busy,setBusy]=useState('');
  const [online,setOnline]=useState(navigator.onLine);
  const [offlineReady,setOfflineReady]=useState(false);
  const [offlineFailed,setOfflineFailed]=useState(false);
  const [focus,setFocus]=useState<Focus>();
  const [focusedCard,setFocusedCard]=useState<CardFocus>();
  const [sheets,setSheets]=useState<Awaited<ReturnType<typeof generateSheets>>>([]);
  const [resize,setResize]=useState(false);
  const frame=useRef<HTMLDivElement>(null),importInput=useRef<HTMLInputElement>(null),backupInput=useRef<HTMLInputElement>(null);
  const printRoot=useRef<HTMLDivElement>(null);
  const seq=useRef(0), pending=useRef(0), printing=useRef(false);
  const toastTimer=useRef<number>();
  const project=all.find(p=>p.id===projectId)||all[0];
  const doc=project?.docs.find(d=>d.id===project.activeDoc)||project?.docs[0];

  function toast(text:string){setHint(text);clearTimeout(toastTimer.current);toastTimer.current=window.setTimeout(()=>setHint(''),4400);}
  function assign(projects:Project[]) {allRef.current=projects;setAll(projects);}
  function commit(p:Project,add:Doc[]=[],remove:string[]=[]) {
    const next={...p,updated:Date.now()};
    const list=allRef.current;
    assign(list.some(item=>item.id===next.id)?list.map(item=>item.id===next.id?next:item):[next,...list]);
    const version=++pending.current;
    const keep=(problem:boolean)=>{if(version===pending.current)setSaveError(problem);};
    const persistence=saveProject(next,add,remove);
    void persistence.then(()=>keep(false),()=>{keep(true);toast('Could not save to this device. Make a JSON backup before closing.');});
    return persistence;
  }
  function update(fn:(p:Project)=>Project,id=project?.id) {
    const p=allRef.current.find(item=>item.id===id);
    if(p) void commit(fn(p));
  }
  function pick(id:string) {
    setProjectId(id);pref(LAST,id);setModal(undefined);setCollapsed(false);setFocus(undefined);setFocusedCard(undefined);setTool(t=>({...t,mode:'select'}));
    if(phoneLayout()) setView('document');
  }
  useEffect(()=>{
    let active=true;
    void (async()=>{
      try {
        let items=await readProjects();
        if(!items.length) {
          let starter:Project;
          try {starter=await starterProject();} catch {starter=blankProject('Untitled project');}
          await seedIfEmpty(starter);
          items=await readProjects();
        }
        if(!active) return;
        assign(items);
        const match=items.find(p=>p.id===getPref(LAST))||items[0];
        setProjectId(match?.id);setReady(true);
      } catch {
        if(active){setFailure('SolidText could not open browser storage. Check that site data is allowed, then try again.');setReady(true);}
      }
    })();
    return ()=>{active=false;};
  },[]);
  useEffect(()=>{
    document.documentElement.dataset.theme=theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#181b24':'#f7f6f2');
    pref(THEME,theme);
  },[theme]);
  useEffect(()=>{pref(SPLIT,String(split));},[split]);
  useEffect(()=>{pref(LAST_LINKS,String(showLinks));},[showLinks]);
  useEffect(()=>{
    const media=matchMedia('(max-width: 767px)');
    const respond=()=>{setView(media.matches?'document':'split');};
    media.addEventListener('change',respond);
    const net=()=>setOnline(navigator.onLine);
    const fail=()=>setOfflineFailed(true);
    window.addEventListener('online',net);window.addEventListener('offline',net);window.addEventListener('solidtext-offline-unavailable',fail);
    let active=true;
    if('serviceWorker' in navigator&&import.meta.env.PROD) void navigator.serviceWorker.ready.then(()=>{if(active)setOfflineReady(true);});
    return ()=>{active=false;media.removeEventListener('change',respond);window.removeEventListener('online',net);window.removeEventListener('offline',net);window.removeEventListener('solidtext-offline-unavailable',fail);};
  },[]);
  useEffect(()=>{
    const keys=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(ready&&!failure)setModal('search');}};
    window.addEventListener('keydown',keys);
    return ()=>window.removeEventListener('keydown',keys);
  },[ready,failure]);

  function toggleLinks(){
    if(showLinks){setShowLinks(false);return;}
    setShowLinks(true);setCollapsed(false);setView('split');
  }
  function jump(anchor:Anchor) {
    if(!project?.docs.some(d=>d.id===anchor.docId)) return;
    update(p=>({...p,activeDoc:anchor.docId}));
    setCollapsed(false);if(phoneLayout()&&view!=='split')setView('document');
    setFocus({anchor,seq:++seq.current});
  }
  function revealCard(id:string) {
    if(phoneLayout()&&view!=='split')setView('canvas');
    setFocusedCard({id,seq:++seq.current});
  }
  function searchPick(hit:SearchHit) {setModal(undefined);if(hit.source)jump(hit.source);if(hit.cardId)revealCard(hit.cardId);}
  function excerpt(source:Anchor,text:string,image?:string) {
    const id=uid();
    const words=text.trim().split(/\s+/).slice(0,7).join(' ');
    const draft:Card={id,kind:image?'image':'text',x:24,y:28,width:234,source,title:image?`Page ${source.pageNumber} clip`:(words.length>44?`${words.slice(0,42).trimEnd()}…`:words||'Text excerpt'),text,tag:image?'blue':'yellow',image};
    update(p=>{
      const n=p.cards.length;
      const used=p.cards.some(c=>Math.abs(c.x-draft.x)<140&&Math.abs(c.y-draft.y)<100);
      if(used){draft.x=24+(n%2)*255;draft.y=Math.max(...p.cards.map(c=>c.y),-195)+190;}
      return {...p,cards:[...p.cards,draft]};
    });
    if(!phoneLayout()||view==='split') revealCard(id);
    toast(image?'Image clipped to your canvas':'Excerpt sent to your canvas');
  }
  function addHighlight(source:Anchor,text:string,tag:Highlight['tag']) {
    update(p=>({...p,highlights:[...p.highlights,{id:uid(),source,text,tag}]}));
    toast('Highlight saved');
  }
  async function importPdfs(files:FileList|null) {
    if(!files?.length||!project||busy) return;
    const id=project.id;
    setBusy('Importing PDFs…');
    const items=Array.from(files),docs:Doc[]=[],failures:string[]=[];
    try {
      for(const file of items) {
        try {
          if(file.size>MAX_PDF_SIZE) throw new Error('PDFs can be up to 100 MB each.');
          if(!(await isPdf(file))) throw new Error('Choose a valid PDF file.');
          const d={id:uid(),name:file.name,bytes:file,pageCount:1,addedAt:Date.now()};
          const parsed=await loadPdf(d);docs.push({...d,pageCount:parsed.numPages});
        } catch(error) {
          failures.push(error instanceof Error&&error.name==='PasswordException'?'Password-protected PDFs are not supported yet.':error instanceof Error&&error.name==='InvalidPDFException'?'This PDF could not be opened.':errMessage(error));
        }
      }
      const target=allRef.current.find(p=>p.id===id);
      if(target&&docs.length) {
        await commit({...target,docs:[...target.docs,...docs],activeDoc:docs[0].id},docs);
        if(projectId===id){setCollapsed(false);setFocus(undefined);if(phoneLayout())setView('document');}
        void navigator.storage?.persist?.().catch(()=>{});
      }
      toast(docs.length?`Imported ${docs.length===1?'1 PDF':`${docs.length} PDFs`}${failures.length?` · ${failures.length} skipped`:''}`:failures[0]||'No PDFs were imported.');
    } catch {toast('Import could not be saved to this device.');}
    finally {setBusy('');}
  }
  function createProject(e:FormEvent){
    e.preventDefault();if(!newName.trim())return;
    const p=blankProject(newName.trim());void commit(p);pick(p.id);setNewName('');toast('Project created');
  }
  function rename(e:FormEvent){
    e.preventDefault();if(!name.trim()||!project)return;
    update(p=>({...p,name:name.trim()}));toast('Project renamed');
  }
  function removeDocument(){
    if(!project||!doc)return;
    const removed=project.cards.filter(c=>c.source?.docId===doc.id).length;
    const rest=project.docs.filter(d=>d.id!==doc.id);
    void commit({...project,docs:rest,activeDoc:rest[0]?.id,highlights:project.highlights.filter(h=>h.source.docId!==doc.id),pageInk:project.pageInk.filter(i=>i.docId!==doc.id),cards:project.cards.map(c=>c.source?.docId===doc.id?{...c,source:undefined}:c)},[],[doc.id]);
    setFocus(undefined);setModal(undefined);toast(removed?'PDF removed; its canvas cards were kept':'PDF removed');
  }
  async function restoreProject(file?:File){
    if(!file||busy)return;
    setBusy('Restoring backup…');
    try {
      const restored=await restore(file);
      await commit(restored,restored.docs);pick(restored.id);toast('Backup restored as a new project');
    } catch(error){toast(error instanceof SyntaxError?'That file is not valid JSON.':errMessage(error));}
    finally{setBusy('');}
  }
  async function exportJson(){
    if(!project||busy)return;
    setModal(undefined);setBusy('Preparing backup…');
    try{download(await serialize(project),`${projectFilename(project.name)}.solidtext.json`,'application/json');toast('JSON backup downloaded');}
    catch(error){toast(errMessage(error));} finally{setBusy('');}
  }
  async function print(){
    if(!project?.docs.length||busy||printing.current)return;
    setModal(undefined);setBusy('Preparing annotated pages…');printing.current=true;
    try{
      const next=await generateSheets(project);
      setSheets(next);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      await Promise.all(Array.from(printRoot.current?.querySelectorAll('img')||[],img=>img.decode().catch(()=>{})));
      const clean=()=>{next.forEach(sheet=>URL.revokeObjectURL(sheet.url));setSheets([]);printing.current=false;};
      window.addEventListener('afterprint',clean,{once:true});
      setBusy('');window.print();
    }catch(error){printing.current=false;setBusy('');toast(errMessage(error));}
  }
  const status=saveError?'Not saved':offlineFailed?'Offline setup failed':offlineReady?'Saved on device':!online?'Offline':'On this device';
  const portrait=()=>phoneLayout();
  return <div className="solid-app" data-view={view}>
    <header className="topbar">
      <div className="brand" aria-label="SolidText"><span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><rect x="7.4" y="6.4" width="13.6" height="18" rx="2.3" stroke="currentColor" strokeWidth="1.9"/><rect x="12" y="9" width="13.2" height="16.7" rx="2.3" fill="#3059dd" stroke="currentColor" strokeWidth="1.8"/><path d="M15.8 14h5.5m-5.5 4.2h5.5m-5.5 4.15h3.1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg></span><span className="wordmark">SolidText</span></div>
      <span className="top-divider" aria-hidden="true"/>
      {project&&<button className="project-picker" onClick={()=>{setName(project.name);setModal('projects');}} aria-label="Projects"><FolderOpen size={17}/><span>{project.name}</span><ChevronDown size={13}/></button>}
      <div className="top-spacer"/>
      {project&&<>
        <button className="icon-btn search-trigger" aria-label="Search project" onClick={()=>setModal('search')} title="Search project (Ctrl/⌘ K)"><Search size={19}/><span>Search</span><kbd>⌘ K</kbd></button>
        <button className="icon-btn theme-trigger" aria-label={theme==='light'?'Dark mode':'Light mode'} title={theme==='light'?'Dark mode':'Light mode'} onClick={()=>setTheme(theme==='light'?'dark':'light')}>{theme==='light'?<Moon size={18}/>:<Sun size={18}/>}</button>
        <button className="btn export-btn" onClick={()=>setModal('export')} aria-label="Export and backup" title="Export and backup"><ArrowDownToLine size={17}/><span>Export</span></button>
        <button className="btn primary import-btn" onClick={()=>importInput.current?.click()} aria-label="Import PDF" disabled={!!busy} title="Import PDF"><Plus size={19}/><span>Import PDF</span></button>
      </>}
    </header>
    {!project?<main className="start-screen"><div className="start-card"><BookOpen size={33}/><h1>{failure?'Storage needs attention':'Opening SolidText'}</h1><p>{failure||'Getting your reading workspace ready…'}</p>{failure&&<button className="btn primary" onClick={()=>location.reload()}>Try again</button>}</div></main>:<>
      <div className="utility" aria-label="Drawing and workspace tools">
        <div className="mode-buttons" role="group" aria-label="Drawing tools">
          {modes.map(({id,title,label,icon:Icon})=><button key={id} className="tool-btn" type="button" aria-label={title} aria-pressed={tool.mode===id} title={title} onClick={()=>setTool(t=>({...t,mode:id as Mode}))}><Icon size={16}/><span>{label}</span></button>)}
        </div>
        <span className="utility-divider"/>
        <label className="stroke-color" title="Ink color"><input aria-label="Ink color" type="color" value={tool.color} onChange={e=>setTool(t=>({...t,color:e.target.value}))}/></label>
        <label className="stroke-size" title="Stroke width"><span className="stroke-size-icon"/><select aria-label="Stroke width" value={tool.size} onChange={e=>setTool(t=>({...t,size:Number(e.target.value)}))}><option value={2}>2</option><option value={3}>3</option><option value={5}>5</option><option value={8}>8</option><option value={12}>12</option></select></label>
        <button className="tool-btn stylus" aria-label="Stylus only" aria-pressed={tool.stylus} title="Stylus only (touch scrolls instead of drawing)" onClick={()=>setTool(t=>({...t,stylus:!t.stylus}))}><ShieldCheck size={17}/><span>Stylus only</span></button>
        <span className="utility-gap"/>
        <button className="tool-btn pdf-links" aria-pressed={showLinks} aria-label="PDF Links" onClick={toggleLinks} title="Show live links across the split"><Link2 size={17}/><span>PDF Links</span>{showLinks&&<i/>}</button>
      </div>
      <nav className="view-tabs" aria-label="Workspace view">
        {([{id:'document',label:'Document',icon:FileText},{id:'split',label:'Split',icon:LayoutPanelLeft},{id:'canvas',label:'Canvas',icon:PanelsTopLeft}] as const).map(({id,label,icon:Icon})=><button key={id} aria-pressed={view===id} onClick={()=>setView(id)}><Icon size={16}/>{label}</button>)}
      </nav>
      <main className={`editor-frame${resize?' resizing':''}`} ref={frame} style={{'--split':`${split}%`} as CSSProperties}>
        <section className="document-pane pane" aria-label="Document pane">
          <div className="document-tabs">
            <div className="tab-scroll" role="tablist" aria-label="Open PDFs">
              {project.docs.map(d=><button key={d.id} role="tab" aria-selected={d.id===doc?.id} title={d.name} onClick={()=>{setFocus(undefined);setCollapsed(false);update(p=>({...p,activeDoc:d.id}));}}><FileText size={15}/><span>{d.name}</span></button>)}
              {!project.docs.length&&<span className="empty-tabs"><FileText size={15}/> Documents</span>}
            </div>
            {doc&&<button className="icon-btn doc-actions" aria-label="Document actions" title="Document actions" onClick={()=>setModal('remove')}><Ellipsis size={19}/></button>}
          </div>
          <PdfPane key={project.id} doc={doc} cards={project.cards} highlights={project.highlights} ink={project.pageInk} tool={tool} focus={focus} collapsed={collapsed} onCollapse={setCollapsed} onHighlight={addHighlight} onExcerpt={excerpt} onInk={(pageNumber,strokes)=>{if(doc)update(p=>({...p,pageInk:[...p.pageInk.filter(i=>i.docId!==doc.id||i.pageNumber!==pageNumber),{docId:doc.id,pageNumber,strokes}]}));}} onJump={jump} onCardFocus={revealCard} onImport={()=>importInput.current?.click()}/>
        </section>
        <div className="splitter" tabIndex={0} role="separator" aria-label="Resize document and canvas" aria-orientation={portrait()?'horizontal':'vertical'} aria-valuenow={Math.round(split)} aria-valuemin={32} aria-valuemax={68} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);setResize(true);}} onPointerMove={e=>{
          if(!e.currentTarget.hasPointerCapture(e.pointerId)||!frame.current)return;
          const r=frame.current.getBoundingClientRect(),next=portrait()?(e.clientY-r.top)/r.height:(e.clientX-r.left)/r.width;
          setSplit(clamp(next*100,32,68));
        }} onPointerUp={()=>setResize(false)} onPointerCancel={()=>setResize(false)} onLostPointerCapture={()=>setResize(false)} onDoubleClick={()=>setSplit(52)} onKeyDown={e=>{
          if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key)) {e.preventDefault();setSplit(old=>e.key==='Home'?32:e.key==='End'?68:clamp(old+(['ArrowRight','ArrowDown'].includes(e.key)?3:-3),32,68));}
        }}><span/></div>
        <section className="workbench pane" aria-label="Canvas pane">
          <CanvasPane key={project.id} cards={project.cards} links={project.links} ink={project.canvasInk} tool={tool} focus={focusedCard} onCards={cards=>update(p=>({...p,cards}))} onLinks={links=>update(p=>({...p,links}))} onDelete={cardId=>update(p=>({...p,cards:p.cards.filter(c=>c.id!==cardId),links:p.links.filter(l=>l.a!==cardId&&l.b!==cardId)}))} onInk={canvasInk=>update(p=>({...p,canvasInk}))} onJump={jump}/>
        </section>
        <InkThreads frame={frame} cards={project.cards} docId={doc?.id} visible={view==='split'&&showLinks&&!collapsed} onSource={id=>{const a=project.cards.find(c=>c.id===id)?.source;if(a)jump(a);}} onCard={revealCard}/>
      </main>
      <footer className="statusbar"><span>{saveError?<Unplug size={13}/>:!online?<CloudOff size={13}/>:<span className="status-dot"/>}{busy||status}</span><span className="status-counts">{project.docs.length} {project.docs.length===1?'document':'documents'}<b>·</b>{project.cards.length} {project.cards.length===1?'card':'cards'}</span><span className="status-private"><ShieldCheck size={13}/> Private by design</span></footer>
    </>}
    <input ref={importInput} type="file" accept="application/pdf,.pdf" multiple aria-label="Choose PDFs to import" className="sr-only" tabIndex={-1} onChange={e=>{void importPdfs(e.target.files);e.target.value='';}}/>
    <input ref={backupInput} type="file" accept="application/json,.json" aria-label="Choose a SolidText backup" className="sr-only" tabIndex={-1} onChange={e=>{void restoreProject(e.target.files?.[0]);e.target.value='';}}/>
    {hint&&<div className="toast" role="status"><span>{hint}</span><button className="icon-btn" aria-label="Dismiss notice" onClick={()=>setHint('')}><X size={17}/></button></div>}
    {modal&&project&&<Dialog key={modal} label={modal==='search'?'Search project':modal==='projects'?'Projects':modal==='remove'?'Document actions':'Export and backup'} onClose={()=>setModal(undefined)}>
      {modal==='search'&&<ProjectSearch project={project} onPick={searchPick} onClose={()=>setModal(undefined)}/>}
      {modal==='projects'&&<>
        <div className="dialog-title"><div><h2>Projects</h2><p>Separate workspaces, saved on this device.</p></div><button className="icon-btn" aria-label="Close projects" onClick={()=>setModal(undefined)}><X size={18}/></button></div>
        <div className="project-list">{all.map(p=><button className={p.id===project.id?'chosen':''} key={p.id} onClick={()=>pick(p.id)}><FolderOpen size={18}/><span><strong>{p.name}</strong><small>{p.docs.length} {p.docs.length===1?'PDF':'PDFs'} · {p.cards.length} {p.cards.length===1?'card':'cards'}</small></span>{p.id===project.id&&<Check size={17}/>}</button>)}</div>
        <form className="project-form" onSubmit={createProject}><label>New project<input value={newName} onChange={e=>setNewName(e.target.value)} maxLength={90} placeholder="e.g. Thesis reading"/></label><button className="btn primary" type="submit" disabled={!newName.trim()}><Plus size={17}/>Create</button></form>
        <form className="project-form" onSubmit={rename}><label>Rename current project<input value={name} onChange={e=>setName(e.target.value)} maxLength={90}/></label><button className="btn" type="submit" disabled={!name.trim()||name.trim()===project.name}>Save name</button></form>
      </>}
      {modal==='export'&&<>
        <div className="dialog-title"><div><h2>Export &amp; backup</h2><p>Take your work with you, or save a copy to restore later.</p></div><button className="icon-btn" aria-label="Close export" onClick={()=>setModal(undefined)}><X size={18}/></button></div>
        <div className="dialog-actions">
          <button onClick={()=>{download(markdown(project),`${projectFilename(project.name)}.md`,'text/markdown');setModal(undefined);toast('Markdown summary downloaded');}}><FileText size={20}/><span><strong>Markdown summary</strong><small>Highlights, excerpts, notes and connections</small></span></button>
          <button onClick={()=>void print()} disabled={!project.docs.length||!!busy}><Printer size={20}/><span><strong>Print / Save annotated PDF</strong><small>PDF pages with saved highlights and ink</small></span></button>
          <button onClick={()=>void exportJson()} disabled={!!busy}><Download size={20}/><span><strong>Download JSON backup</strong><small>Original PDFs, cards, links and annotations</small></span></button>
          <button onClick={()=>{setModal(undefined);backupInput.current?.click();}} disabled={!!busy}><Upload size={20}/><span><strong>Restore JSON backup</strong><small>Opens a copy without overwriting your work</small></span></button>
        </div>
        <p className="aux-copy">Projects live on this device. Clearing browser data can remove them, so keep a backup.</p>
      </>}
      {modal==='remove'&&doc&&<>
        <div className="dialog-title"><div><h2>Document actions</h2><p>{doc.name}</p></div><button className="icon-btn" aria-label="Close document actions" onClick={()=>setModal(undefined)}><X size={18}/></button></div>
        <div className="dialog-actions"><button className="destructive" onClick={removeDocument}><Trash2 size={19}/><span><strong>Remove this PDF</strong><small>Deletes its page highlights and ink. Canvas cards are kept without their jump-back source.</small></span></button></div>
      </>}
    </Dialog>}
    <div className="print-sheets" ref={printRoot} aria-hidden="true">{sheets.map(s=><figure key={s.url}><img src={s.url} alt=""/><figcaption>{s.title} · page {s.page}</figcaption></figure>)}</div>
  </div>;
}

```

## test/build.test.mjs

```mjs
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { stageOffline } from './build-cache.mjs';

const publicDir = new URL('../public/', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
const pdfFile = 'sample-research-brief.pdf';
const workerFile = 'assets/pdf.worker.min-sample.mjs';
const stagedPaths = source => JSON.parse(source.match(/const FILES = (\[.*\]);/)?.[1] ?? 'null');

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'solidtext-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(publicDir, dir, { recursive: true });
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<title>SolidText</title>');
  await writeFile(join(dir, workerFile), 'export const demoWorker = true;');
  await writeFile(join(dir, 'assets/site notes.css'), ':root{color:indigo}');
  return dir;
}

test('install manifest points to the shipped SVG/PNG identities with correct dimensions', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', publicDir), 'utf8'));
  assert.equal(manifest.name, 'SolidText');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './');
  assert.ok(manifest.icons.some(i => i.sizes === '192x192' && i.purpose.includes('any')));
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose.includes('maskable')));
  for (const { src, sizes } of [...manifest.icons, { src: 'apple-touch-icon.png', sizes: '180x180' }]) {
    const url = new URL(src, publicDir);
    assert.ok(url.href.startsWith(publicDir.href));
    const image = await readFile(url);
    assert.deepEqual([...image.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(`${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`, sizes);
  }
  assert.match(await readFile(new URL('icon.svg', publicDir), 'utf8'), /<svg[^>]+viewBox="0 0 512 512"/);
});

test('four PDF pages are selectable and the demo data points to the exact lines', async t => {
  const file = await readFile(new URL(pdfFile, publicDir));
  assert.equal(file.subarray(0, 5).toString(), '%PDF-');
  const sample = await readFile(new URL('../src/sample.ts', import.meta.url), 'utf8');
  const anchors = Array.from(sample.matchAll(/const sourceOf\w+: Anchor = (\{.*\});/g), m => JSON.parse(m[1]));
  assert.equal(anchors.length, 4);
  const task = getDocument({ data: new Uint8Array(file), isEvalSupported: false, useSystemFonts: false });
  t.after(() => task.destroy());
  const pdf = await task.promise;
  assert.equal(pdf.numPages, 4);
  for (const [index, needle] of [
    'Show the passage behind a suggestion before asking someone to trust it.',
    'After an interruption, reopen the exact page and zoom level the reader left.',
    'A thumb tap should not be the only way to undo a pen stroke.',
    'A good test includes a real interruption, not just a scripted task.',
  ].entries()) {
    const { pageNumber, rect, rects } = anchors[index];
    assert.equal(pageNumber, index + 1);
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    function inside(item, r) {
      const [x, y] = viewport.convertToViewportPoint(item.transform[4] + item.width / 2, item.transform[5]);
      return x/viewport.width >= r.x && x/viewport.width <= r.x+r.w &&
        y/viewport.height >= r.y && y/viewport.height <= r.y+r.h;
    }
    const matched = items.filter(item => item.str && (rects || [rect]).some(r => inside(item, r)))
      .map(item => item.str.trim()).filter(Boolean).join(' ');
    assert.equal(matched, needle);
    assert.ok(sample.includes(needle));
  }
});

test('offline builder stages every public and bundled asset with deterministic content versioning', async t => {
  const dir = await fixture(t);
  const first = await stageOffline(dir);
  const source = await readFile(join(dir, 'sw.js'), 'utf8');
  assert.deepEqual(stagedPaths(source), first.paths);
  for (const required of ['index.html', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', pdfFile, workerFile, 'assets/site%20notes.css']) {
    assert.ok(first.paths.includes(required), `${required} must be precached`);
  }
  assert.ok(!first.paths.includes('sw.js'));
  assert.deepEqual(await stageOffline(dir), first);
  await writeFile(join(dir, workerFile), 'export const demoWorker = false;');
  const second = await stageOffline(dir);
  assert.notEqual(second.version, first.version);
  assert.deepEqual(second.paths, first.paths);
});

test('service worker primes before claiming, opens the offline shell, and bypasses user traffic', async t => {
  const dir = await fixture(t);
  const { version, paths } = await stageOffline(dir);
  const scope = 'https://example.test/app/';
  const listeners = new Map();
  const active = `solidtext-shell-${version}`;
  const stores = new Map([['solidtext-shell-previous', new Map()], ['other-cache', new Map()]]);
  const downloaded = [];
  let offline = false;
  let claimed = false;
  let preload = false;
  const network = async req => {
    if (offline) throw new TypeError('Offline');
    return new Response(`network ${req.url}`);
  };
  const self = {
    registration: { scope, navigationPreload: { enable: async () => { preload = true; } } },
    clients: { claim: async () => { claimed = true; } },
    addEventListener: (name, cb) => listeners.set(name, cb),
  };
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
    open: async name => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        addAll: async requests => {
          for (const req of requests) {
            assert.equal(req.cache, 'reload');
            store.set(req.url, await network(req));
            downloaded.push(req.url);
          }
        },
        match: async (req, options) => {
          if (typeof req !== 'string') assert.equal(options?.ignoreVary, true);
          return store.get(typeof req === 'string' ? req : req.url)?.clone();
        },
      };
    },
  };
  const code = await readFile(join(dir, 'sw.js'), 'utf8');
  runInNewContext(code, { self, caches, URL, Request, Response, fetch: network });
  async function lifecycle(name) {
    let done;
    listeners.get(name)({ waitUntil: promise => { done = promise; } });
    assert.ok(done, `${name} waits for its asynchronous work`);
    await done;
  }
  function request(url, mode, method = 'GET', headers = {}) {
    let done;
    listeners.get('fetch')({
      request: { url: new URL(url, scope).href, method, mode, headers: new Headers(headers) },
      preloadResponse: Promise.resolve(undefined),
      respondWith: promise => { done = promise; },
    });
    return done;
  }
  await lifecycle('install');
  assert.deepEqual(downloaded, paths.map(path => path === 'index.html' ? scope : new URL(path, scope).href));
  assert.equal(claimed, false);
  await lifecycle('activate');
  assert.ok(claimed && preload);
  assert.deepEqual((await caches.keys()).sort(), ['other-cache', active].sort());
  assert.equal(await (await request('./?project=study', 'navigate')).text(), `network ${scope}?project=study`);
  offline = true;
  assert.equal(await (await request('./?project=study', 'navigate')).text(), `network ${scope}`);
  assert.equal(await (await request(pdfFile, 'cors')).text(), `network ${scope}${pdfFile}`);
  assert.equal(await (await request(workerFile, 'same-origin')).text(), `network ${scope}${workerFile}`);
  assert.equal(request(pdfFile, 'cors', 'GET', { range: 'bytes=0-100' }), undefined);
  assert.equal(request('blob:https://example.test/private-note', 'cors'), undefined);
  assert.equal(request('https://other.example/report.pdf', 'cors'), undefined);
  assert.equal(request('imported.pdf', 'cors'), undefined);
  assert.equal(request('index.html', 'same-origin', 'POST'), undefined);
});

test('production Vite output includes its locally served PDF.js worker and entry bundles in the cache', {
  skip: !existsSync(new URL('index.html', dist)) && 'Run npm run build to check the actual production tree as well.',
}, async () => {
  const paths = stagedPaths(await readFile(new URL('sw.js', dist), 'utf8'));
  assert.ok(paths.includes(pdfFile));
  assert.ok(paths.includes('index.html'));
  assert.ok(paths.some(path => /pdf[.-]worker[^/]*\.mjs$/.test(path)), 'the bundled PDF.js worker must have a precache entry');
  const html = await readFile(new URL('index.html', dist), 'utf8');
  for (const match of html.matchAll(/(?:src|href)="\/([^\"]+)"/g)) {
    assert.ok(paths.includes(match[1]), `HTML entry ${match[1]} must load without network`);
  }
  for (const path of paths) assert.ok(existsSync(new URL(path, dist)), `${path} missing from production build`);
});

```

## test/e2e.mjs

```mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const base = process.env.BASE_URL || 'http://localhost:4173';
const out = resolve(process.env.QA_DIR || 'test-results');
const quick = process.env.SMOKE_ONLY === '1';
const offline = process.env.QA_OFFLINE !== '0';
await mkdir(out,{recursive:true});
const browser = await chromium.launch({headless:true,args:['--no-sandbox']});
const evidence = [];
const record = line=>{evidence.push(line); console.log(line);};
const fa = (page,name)=>page.getByRole('button',{name,exact:true});
const firstPage = page=>page.locator('.pdf-scroll .pdf-page[data-page-number="1"]');
const captures = [];
let errors = [];
function observe(page,context) {
  page.on('pageerror', error=>errors.push(`uncaught: ${error.message}`));
  page.on('console', msg=>{if(msg.type()==='error') errors.push(`console: ${msg.text()}`);});
  context.on('response',res=>{if(res.status()>=400&&res.url().startsWith(base)) errors.push(`http ${res.status()}: ${res.url()}`);});
}
async function initial(page) {
  const response=await page.goto(base,{waitUntil:'domcontentloaded'});
  assert.equal(response?.status(),200);
  await page.waitForSelector('.pdf-page[data-pdf-page-ready="true"]');
  const canvas=firstPage(page).locator('canvas').first();
  await canvas.waitFor();
  await page.waitForFunction(()=>{
    const canvas=document.querySelector('.pdf-page[data-page-number="1"] canvas');
    if(!canvas||canvas.width<200)return false;
    return canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((c,i)=>i%4===0&&c<100);
  },{},{timeout:15000});
  await page.waitForFunction(()=>document.querySelector('.pdf-page[data-page-number="1"] .textLayer')?.textContent.toLowerCase().includes('mobile'));
}
async function width(page,expected){
  const metrics=await page.evaluate(()=>({html:document.documentElement.scrollWidth,body:document.body.scrollWidth,root:document.querySelector('.solid-app').getBoundingClientRect().width}));
  assert.equal(metrics.html,expected);assert.equal(metrics.body,expected);assert.equal(metrics.root,expected);
}
async function shot(page,name){await page.screenshot({path:resolve(out,name),animations:'disabled'});captures.push(name);}
async function chooseText(page) {
  await page.waitForSelector('.pdf-page[data-page-number="1"] .textLayer span:not(.markedContent)');
  await page.evaluate(()=>{
    const spans=Array.from(document.querySelectorAll('.pdf-page[data-page-number="1"] .textLayer span:not(.markedContent)'));
    const span=spans.find(node=>node.textContent.includes('passage behind'))||spans.find(node=>node.textContent.trim().length>8);
    if(!span) throw new Error('No selectable PDF text found');
    const range=document.createRange();range.selectNodeContents(span);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
  });
}
async function writeSummary(){await writeFile(resolve(out,'e2e-results.json'),JSON.stringify({base,quick,captures,evidence,errors},null,2));}
try {
  const tablet=await browser.newContext({viewport:{width:1024,height:768},hasTouch:true,isMobile:true,deviceScaleFactor:1,acceptDownloads:true});
  const page=await tablet.newPage();observe(page,tablet);
  await initial(page);await width(page,1024);
  assert.equal(await page.locator('[data-card-id]').count(),2);
  await page.getByText('Keep the source',{exact:true}).first().waitFor();
  await shot(page,'tablet-light.png');
  await fa(page,'Collapse').click();
  await page.locator('[data-collapse-view]').waitFor();
  assert.equal(await page.locator('[data-compare-item]').count(),4);
  await shot(page,'tablet-collapse.png');
  await fa(page,'Expand').click();
  await firstPage(page).locator('canvas').first().waitFor();
  await fa(page,'PDF Links').click();
  await page.locator('[data-ink-thread="demo-cite"]').waitFor();
  await shot(page,'tablet-inklinks.png');
  await fa(page,'Dark mode').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await shot(page,'tablet-dark.png');
  await fa(page,'Light mode').click();
  await fa(page,'PDF Links').click();
  record('1024×768 Android-style tablet: nonblank PDF, selectable text layer, 2 demo cards, 4 collapse items, live InkLink, themes and viewport bounds.');
  if(!quick){
    const split=page.getByRole('separator'); const before=await split.getAttribute('aria-valuenow');
    await split.focus();await split.press('ArrowLeft');assert.notEqual(await split.getAttribute('aria-valuenow'),before);
    await chooseText(page);
    await fa(page,'Highlight Green').click();
    await chooseText(page);
    await page.getByRole('button',{name:/send to canvas/i}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-card-id]').length===3);
    await fa(page,'Clip a region').click();
    const pdfBox=await firstPage(page).boundingBox();
    await page.mouse.move(pdfBox.x+pdfBox.width*.16,pdfBox.y+pdfBox.height*.2);
    await page.mouse.down();await page.mouse.move(pdfBox.x+pdfBox.width*.5,pdfBox.y+pdfBox.height*.3,{steps:6});await page.mouse.up();
    await page.waitForFunction(()=>document.querySelectorAll('[data-card-id]').length===4);
    await page.locator('.canvas-viewport img[src^="data:image/png"]').waitFor({state:'attached'});
    await fa(page,'Search project').click();
    await page.getByRole('searchbox').fill('interruption');
    await page.waitForFunction(()=>document.querySelectorAll('.search-results li').length>=2);
    await page.locator('.search-results li').last().getByRole('button').click();
    await page.waitForFunction(()=>Number(document.querySelector('[aria-label="Page number"]').value)>1);
    await fa(page,'Page thumbnails').click();
    await fa(page,'Go to page 1').click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Page number"]').value==='1');
    await page.locator('input[aria-label="Choose PDFs to import"]').setInputFiles({name:'QA import.pdf',mimeType:'application/pdf',buffer:await readFile(new URL('../public/sample-research-brief.pdf',import.meta.url))});
    await page.getByRole('tab',{name:'QA import.pdf'}).waitFor();
    assert.equal(await page.getByRole('tab').count(),2);
    await fa(page,'Export and backup').click();
    const md=page.waitForEvent('download'); await page.getByRole('button',{name:/markdown summary/i}).click();
    assert.match((await md).suggestedFilename(),/\.md$/);
    await fa(page,'Export and backup').click();
    const json=page.waitForEvent('download'); await page.getByRole('button',{name:/download json backup/i}).click();
    const backup=await json; await backup.saveAs(resolve(out,'qa-backup.json'));
    const data=JSON.parse(await readFile(resolve(out,'qa-backup.json'),'utf8'));
    assert.equal(data.project.docs.length,2);assert.equal(data.project.cards.length,4);
    await page.locator('input[aria-label="Choose a SolidText backup"]').setInputFiles(resolve(out,'qa-backup.json'));
    await page.waitForFunction(()=>document.querySelector('.project-picker')?.textContent.includes('(restored)'));
    assert.equal(await page.getByRole('tab').count(),2);
    await page.evaluate(()=>{window.print=()=>{window.dispatchEvent(new Event('afterprint'));document.body.dataset.printed='true';};});
    await fa(page,'Export and backup').click(); await page.getByRole('button',{name:/print \/ save annotated pdf/i}).click();
    await page.waitForFunction(()=>document.body.dataset.printed==='true');
    record('Tablet interactions: highlight from native selection, text excerpt, region PNG clip, cross-page search jump, page thumbnails, multi-PDF import, Markdown and JSON download, JSON restore, annotated pages prepared and print invoked.');
  }
  await tablet.close();

  const mobile=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1});
  const phone=await mobile.newPage();observe(phone,mobile);
  await initial(phone);await width(phone,390);
  await shot(phone,'phone-document.png');
  await fa(phone,'Split').tap();await width(phone,390);
  await phone.locator('.canvas-viewport').waitFor();
  await shot(phone,'phone-split.png');
  await fa(phone,'Canvas').tap();
  await fa(phone,'Fit all canvas items').tap();
  await shot(phone,'phone-canvas.png');
  console.log('Phone layouts captured; checking persistence and offline assets.');
  await fa(phone,'Add note').tap();
  const newNote=phone.locator('[data-card-id]').last();
  await newNote.waitFor();
  await phone.waitForFunction(()=>document.querySelectorAll('[data-card-id]').length===3);
  if(offline){
    await phone.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await mobile.setOffline(true);
  }
  await phone.reload({waitUntil:'domcontentloaded'});
  await phone.waitForSelector('.pdf-page[data-pdf-page-ready="true"]',{timeout:11000});
  await fa(phone,'Canvas').tap();
  assert.equal(await phone.locator('[data-card-id]').count(),3);
  await width(phone,390);
  record(`390×844 Android-style phone: Document, Split, Canvas; no horizontal overflow; new note survives ${offline?'airplane-mode reload with service worker and nonblank PDF':'reload'}.`);
  await mobile.close();
  assert.deepEqual(errors,[]);
  await writeSummary();
  console.log('Zero console, page and HTTP errors. Screenshots:',captures.join(', '));
} catch(error){errors.push(error.stack||String(error));await writeSummary();throw error;}
finally{await browser.close();}

```

## test/sw-template.js

```js
/* SolidText service worker. Offline assets are baked by build-cache.mjs. */
const CACHE_PREFIX = 'solidtext-shell-';
const CACHE_NAME = CACHE_PREFIX + __CACHE_VERSION__;
const FILES = __PRECACHE_PATHS__;
const SCOPE = self.registration.scope;
// Canonical directory URL, not /index.html: static hosts may redirect the latter.
const shell = SCOPE;
const urls = FILES.map(file => file === 'index.html' ? shell : new URL(file, SCOPE).href);
const assets = new Set(urls);

self.addEventListener('install', event => {
  // Revalidate downloads: browser HTTP cache may still have the previous index.html.
  // Cache.addAll is atomic; the previous installation remains intact on failure.
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(
    urls.map(url => new Request(url, { cache: 'reload', credentials: 'same-origin' })),
  )));
  // Don't skip waiting on updates: existing tabs keep their matching shell until closed.
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys())
      .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); }
      catch { /* Navigation still works without preload. */ }
    }
    await self.clients.claim();
  })());
});

async function documentResponse(event) {
  try {
    const response = (await event.preloadResponse) || await fetch(event.request);
    if (response.status < 500) return response;
  } catch { /* Offline: open the last complete version of the shell. */ }
  const cached = await (await caches.open(CACHE_NAME)).match(shell);
  // A navigation request cannot be fulfilled with a followed redirect response.
  if (cached?.redirected) return new Response(cached.body, { status: cached.status, headers: cached.headers });
  return cached || new Response('SolidText has not finished preparing this device for offline use.', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  if (req.mode === 'navigate') {
    event.respondWith(documentResponse(event));
  } else if (assets.has(req.url) && !req.headers.has('range')) {
    // Only shipped, same-origin files are eligible for caching. Imported PDFs/notes are
    // Blobs in IndexedDB and never enter this cache or go to the network.
    // Module requests can send Origin even when precache requests did not. These
    // immutable same-origin bytes are identical for every origin; ignore Vary.
    event.respondWith((async () => (await (await caches.open(CACHE_NAME)).match(req, { ignoreVary: true })) || fetch(req))());
  }
});

```

