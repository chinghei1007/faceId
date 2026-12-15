import './styles/main.scss';

const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:8000' : window.location.origin);
const app = document.querySelector('#app');
const state = {
  tab: 'people',
  people: [],
  photos: [],
  photoCount: 0,
  review: [],
  jobs: [],
  loading: false,
  error: '',
  selectedPhoto: null,
  photoFaces: [],
  photoPersonId: null,
  photoPersonLabel: '',
  previewFace: null,
  photoZoom: 1,
  expandedJobId: null,
  jobPhotos: {},
  jobPhotoLimits: {},
  limits: { people: 48, photos: 60, review: 60 },
};
const zoomPointers = new Map();
let panState = null;
let pinchState = null;

async function api(path, options = {}) {
  const headers = options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' };
  const response = await fetch(`${API}${path}`, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  if (!response.ok) throw new Error(await response.text() || response.statusText);
  return response.status === 204 ? null : response.json();
}
const img = url => url ? `${API}${url}` : '';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

async function refresh() {
  state.loading = true;
  try {
    const [people,review,jobs,stats] = await Promise.all([api('/api/people'), api('/api/faces/review'), api('/api/jobs'), api('/api/stats')]);
    state.people=people;state.review=review;state.jobs=jobs;state.photoCount=stats.photos;
    if (state.tab === 'photos') state.photos = await api(state.photoPersonId ? `/api/photos?person_id=${state.photoPersonId}` : '/api/photos');
    state.error = '';
  } catch (error) { state.error = error.message; }
  state.loading = false; render();
}
function shell(content) {
  const count = { people: state.people.length, photos: state.photoCount, review: state.review.length, jobs: state.jobs.length };
  return `<div class="shell"><header><div><span class="eyebrow">LOCAL FACE INDEX</span><h1>faceId</h1><p>Stable identities across your activity photos.</p></div><div class="status"><i></i> ${state.loading ? 'Processing' : 'Offline-first'}</div></header><section class="hero"><div><span class="eyebrow light">ACTIVITY IMAGE LIBRARY</span><h2>Turn a photo folder into reviewable people.</h2><p>Local detection, embeddings, clustering, crops, and corrections.</p></div><button class="primary" id="import">Import folder</button></section>${state.error ? `<div class="notice">${esc(state.error)}</div>` : ''}<nav>${[['people','Identities'],['photos','Photos'],['review','Review queue'],['jobs','Imports / jobs']].map(([key,label]) => `<button class="${state.tab===key?'active':''}" data-tab="${key}">${label}<b>${count[key]}</b></button>`).join('')}</nav>${content}<footer>faceId v2 · persisted local library · model provider: configured by backend</footer></div>`;
}
function moreButton(view, total) {
  return state.limits[view] < total
    ? `<button class="small-action load-more" data-load-more="${view}">Load more</button>`
    : '';
}
function peopleView() { return `<section><div class="section-head"><div><h2>Identities</h2><p>Select an identity to browse every matching photo.</p></div><span class="pill">${state.people.reduce((n,p)=>n+p.face_count,0)} faces indexed</span></div><div class="people">${state.people.slice(0,state.limits.people).map(p=>`<article class="person-card" data-person="${p.id}" data-person-label="${esc(p.label)}"><div class="cover">${p.cover_url?`<img loading="lazy" src="${img(p.cover_url)}" alt=""/>`:''}<span>${esc(p.public_id.replace('person_',''))}</span></div><div class="card-body"><div class="person-title"><h3>${esc(p.label)}</h3><button data-rename="${p.id}">Rename</button></div><p>${p.photo_count} photos · ${p.face_count} faces</p><div class="meter"><i style="width:${Math.round(p.average_confidence*100)}%"></i></div><small>${Math.round(p.average_confidence*100)}% confidence</small></div></article>`).join('')||'<div class="empty">Import a folder to create identity clusters.</div>'}</div>${moreButton('people',state.people.length)}</section>`; }
function photoDetail() {
  const photo = state.selectedPhoto;
  if (!photo) return '';
  const boxes = state.photoFaces.map(face => {
    const [x1, y1, x2, y2] = face.bbox;
    return `<div class="face-box" style="left:${x1/photo.width*100}%;top:${y1/photo.height*100}%;width:${(x2-x1)/photo.width*100}%;height:${(y2-y1)/photo.height*100}%"><span>${esc(face.label_override||face.person_label||'Needs review')}</span></div>`;
  }).join('');
  const occurrences = state.photoFaces.map(face => `<div class="occurrence"><div class="occurrence-img">${face.crop_url?`<img src="${img(face.crop_url)}" alt=""/>`:''}</div><strong>${esc(face.label_override||face.person_label||'Needs review')}</strong><small>${Math.round(face.confidence*100)}% confidence</small><button class="small-action" data-reassign="${face.id}" data-current-person="${face.person_id||''}">Reassign</button></div>`).join('');
  const baseWidth=Math.min(photo.width||1200,1060);
  return `<div class="modal-backdrop"><div class="photo-detail"><div class="detail-head"><div><strong>${esc(photo.path.split('/').pop())}</strong><p>${state.photoFaces.length} detected face occurrences</p></div><div class="viewer-controls"><button class="small-action" data-zoom-out aria-label="Zoom out">−</button><span data-zoom-value>${Math.round(state.photoZoom*100)}%</span><button class="small-action" data-zoom-in aria-label="Zoom in">+</button><button class="small-action" data-zoom-reset>Reset</button><button class="small-action danger-action" data-disable-photo="${photo.id}">Disable photo</button><button class="small-action" data-close-photo>Close</button></div></div><div class="photo-viewport" data-photo-viewport><div class="photo-stage" data-photo-stage data-base-width="${baseWidth}" style="width:${baseWidth*state.photoZoom}px"><img draggable="false" src="${img(photo.medium_url||photo.photo_url)}" alt="${esc(photo.path.split('/').pop())}"/>${boxes}</div></div><p class="viewer-hint">Wheel or pinch to zoom · drag to pan · overlays stay aligned</p><div class="occurrence-grid">${occurrences}</div></div></div>`;
}
function facePreview() {
  const face = state.previewFace;
  if (!face) return '';
  return `<div class="modal-backdrop"><div class="photo-detail face-preview"><div class="detail-head"><div><strong>${esc(face.label_override||face.person_label||`Face ${face.id}`)}</strong><p>${Math.round(face.confidence*100)}% confidence</p></div><button class="small-action" data-close-preview>Close</button></div>${face.crop_url?`<img class="face-preview-image" src="${img(face.crop_url)}" alt="Face ${face.id}"/>`:''}<div class="modal-actions"><button class="small-action" data-open-photo="${face.photo_id}">Open original photo</button><button class="small-action" data-reassign="${face.id}" data-current-person="${face.person_id||''}">Reassign</button></div></div></div>`;
}
function photosView() { const filter=state.photoPersonId?`Showing photos for ${esc(state.photoPersonLabel)} <button class="small-action" data-clear-person>Show all photos</button>`:'Every imported photo and its detected face occurrences.';return `<section><div class="section-head"><div><h2>Activity photos</h2><p>${filter}</p></div></div><div class="gallery">${state.photos.slice(0,state.limits.photos).map(p=>`<button class="photo-card" data-photo="${p.id}"><img loading="lazy" src="${img(p.thumb_url||p.medium_url||p.photo_url)}" alt=""/><span>${p.face_count} faces</span><small>${esc(p.path.split('/').pop())}</small></button>`).join('')||'<div class="empty">No photos indexed yet.</div>'}</div>${moreButton('photos',state.photos.length)}${photoDetail()}</section>`; }
function reviewView() { return `<section><div class="section-head"><div><h2>Review queue</h2><p>Select a face to enlarge it, then open the original or correct its identity.</p></div></div><div class="review-list">${state.review.slice(0,state.limits.review).map(f=>`<div class="review-row"><button class="face-thumb" data-preview-face="${f.id}" aria-label="Enlarge face ${f.id}">${f.crop_url?`<img loading="lazy" src="${img(f.crop_url)}" alt=""/>`:''}</button><div><strong>${esc(f.label_override||f.person_label||`Face ${f.id}`)}</strong><p>Confidence ${Math.round(f.confidence*100)}% · detector ${Math.round(f.detector_confidence*100)}%</p></div><button class="small-action" data-open-photo="${f.photo_id}">Open photo</button><button class="small-action" data-reassign="${f.id}" data-current-person="${f.person_id||''}">Reassign</button><button class="small-action" data-label="${f.id}">Label</button><span class="pill warn">${esc(f.assignment_state)}</span></div>`).join('')||'<div class="empty">No faces need review.</div>'}</div>${moreButton('review',state.review.length)}${facePreview()}</section>`; }
function jobsView() { return `<section><div class="section-head"><div><h2>Processing jobs</h2><p>Retry, stop, disable, inspect, or safely remove an imported batch.</p></div></div><div class="jobs">${state.jobs.map(j=>{
  const running=['queued','running'].includes(j.status); const terminal=['completed','completed_with_errors','failed','stopped'].includes(j.status);
  const photos=state.jobPhotos[j.id]||[]; const limit=state.jobPhotoLimits[j.id]||80; const expanded=state.expandedJobId===j.id;
  const photoRows=photos.slice(0,limit).map(p=>`<div class="batch-photo ${p.disabled?'disabled':''}"><img loading="lazy" src="${img(p.thumb_url||p.medium_url||p.photo_url)}" alt=""/><span><strong>${esc(p.path.split('/').pop())}</strong><small>${p.face_count} faces · ${p.disabled?'excluded':'included'}</small></span><button class="small-action" data-toggle-photo="${p.id}" data-photo-enabled="${p.disabled?'true':'false'}" data-job-id="${j.id}">${p.disabled?'Enable':'Disable'}</button></div>`).join('');
  return `<div class="job-wrap"><div class="job"><div class="job-summary"><strong>${esc(j.source_dir.split('/').pop()||j.source_dir)} · Batch v${j.version}</strong><p>${esc(j.source_dir)} · ${esc(j.stage)} · ${j.attempts} attempt${j.attempts===1?'':'s'}</p><div class="job-actions">${j.failed_count?`<button class="small-action" data-retry="${j.id}">Retry failures</button>`:''}${terminal?`<button class="small-action" data-retry-batch="${j.id}">Retry batch</button>`:''}${running?`<button class="small-action" data-stop-batch="${j.id}" ${j.cancel_requested?'disabled':''}>${j.cancel_requested?'Stopping…':'Stop'}</button>`:''}<button class="small-action" data-toggle-batch="${j.id}" data-batch-enabled="${j.content_enabled?'false':'true'}">${j.content_enabled?'Disable batch':'Enable batch'}</button><button class="small-action" data-expand-batch="${j.id}">${expanded?'Hide photos':'Manage photos'}</button><button class="small-action danger-action" data-remove-batch="${j.id}" ${running?'disabled':''}>Remove</button></div></div><span class="pill ${j.status}">${esc(j.status)}</span><div class="job-progress"><i style="width:${j.total?Math.round(j.processed/j.total*100):0}%"></i></div><small>${j.processed}/${j.total} files · ${j.faces_found} faces</small></div>${expanded?`<div class="batch-photos">${photoRows||'<div class="empty">No indexed photos in this batch yet.</div>'}${photos.length>limit?`<button class="small-action batch-more" data-more-batch="${j.id}">Load more photos</button>`:''}</div>`:''}</div>`;
}).join('')||'<div class="empty">No imports yet.</div>'}</div></section>`; }
function render() { const content=state.tab==='people'?peopleView():state.tab==='photos'?photosView():state.tab==='review'?reviewView():jobsView(); app.innerHTML=shell(content); wire(); }
async function runMutation(action) {
  try { state.error=''; await action(); await refresh(); }
  catch (error) { state.error=error.message; render(); }
}
function updatePhotoZoom(next, clientX, clientY) {
  const viewport=document.querySelector('[data-photo-viewport]'); const stage=document.querySelector('[data-photo-stage]');
  if(!viewport||!stage)return;
  const previous=state.photoZoom; next=Math.max(.5,Math.min(4,Math.round(next*100)/100));
  if(next===previous)return;
  const rect=viewport.getBoundingClientRect();
  const anchorX=(clientX??(rect.left+rect.width/2))-rect.left+viewport.scrollLeft;
  const anchorY=(clientY??(rect.top+rect.height/2))-rect.top+viewport.scrollTop;
  state.photoZoom=next; stage.style.width=`${Number(stage.dataset.baseWidth)*next}px`;
  const ratio=next/previous;
  requestAnimationFrame(()=>{viewport.scrollLeft=anchorX*ratio-((clientX??(rect.left+rect.width/2))-rect.left);viewport.scrollTop=anchorY*ratio-((clientY??(rect.top+rect.height/2))-rect.top);});
  const label=document.querySelector('[data-zoom-value]'); if(label)label.textContent=`${Math.round(next*100)}%`;
}
function wirePhotoViewer() {
  const viewport=document.querySelector('[data-photo-viewport]'); if(!viewport)return;
  document.querySelector('[data-zoom-in]')?.addEventListener('click',()=>updatePhotoZoom(state.photoZoom+.25));
  document.querySelector('[data-zoom-out]')?.addEventListener('click',()=>updatePhotoZoom(state.photoZoom-.25));
  document.querySelector('[data-zoom-reset]')?.addEventListener('click',()=>{updatePhotoZoom(1);viewport.scrollTo({left:0,top:0});});
  viewport.addEventListener('wheel',event=>{event.preventDefault();updatePhotoZoom(state.photoZoom+(event.deltaY<0?.2:-.2),event.clientX,event.clientY);},{passive:false});
  const distance=()=>{const points=[...zoomPointers.values()];return points.length<2?0:Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y);};
  viewport.addEventListener('pointerdown',event=>{
    viewport.setPointerCapture(event.pointerId); zoomPointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(zoomPointers.size===2){pinchState={distance:distance(),zoom:state.photoZoom};panState=null;}
    else{panState={id:event.pointerId,x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.classList.add('panning');}
  });
  viewport.addEventListener('pointermove',event=>{
    if(!zoomPointers.has(event.pointerId))return; zoomPointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(zoomPointers.size===2&&pinchState){const points=[...zoomPointers.values()];const centerX=(points[0].x+points[1].x)/2;const centerY=(points[0].y+points[1].y)/2;updatePhotoZoom(pinchState.zoom*distance()/Math.max(1,pinchState.distance),centerX,centerY);return;}
    if(panState&&panState.id===event.pointerId){viewport.scrollLeft=panState.left-(event.clientX-panState.x);viewport.scrollTop=panState.top-(event.clientY-panState.y);}
  });
  const endPointer=event=>{zoomPointers.delete(event.pointerId);if(zoomPointers.size<2)pinchState=null;if(panState?.id===event.pointerId)panState=null;if(!panState)viewport.classList.remove('panning');};
  viewport.addEventListener('pointerup',endPointer);viewport.addEventListener('pointercancel',endPointer);
}
function wire() {
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=async()=>{state.tab=b.dataset.tab;if(state.tab==='photos'){state.photoPersonId=null;state.photoPersonLabel='';state.photos=await api('/api/photos');}render();});
  document.querySelector('#import').onclick=importFolder;
  document.querySelectorAll('[data-rename]').forEach(b=>b.onclick=async event=>{event.stopPropagation();const p=state.people.find(x=>String(x.id)===b.dataset.rename);const label=prompt('Person label',p.label);if(label){await api(`/api/people/${p.id}`,{method:'PATCH',body:JSON.stringify({label})});refresh();}});
  document.querySelectorAll('[data-person]').forEach(card=>card.onclick=async()=>{state.photoPersonId=card.dataset.person;state.photoPersonLabel=card.dataset.personLabel;state.tab='photos';state.photos=await api(`/api/photos?person_id=${state.photoPersonId}`);render();});
  document.querySelectorAll('[data-label]').forEach(b=>b.onclick=async()=>{const label=prompt('Label this face','');if(label){await api(`/api/faces/${b.dataset.label}/label`,{method:'PATCH',body:JSON.stringify({label})});refresh();}});
  document.querySelectorAll('[data-retry]').forEach(b=>b.onclick=()=>runMutation(()=>api(`/api/jobs/${b.dataset.retry}/retry`,{method:'POST',body:JSON.stringify({scope:'failed_files'})})));
  document.querySelectorAll('[data-retry-batch]').forEach(b=>b.onclick=()=>runMutation(()=>api(`/api/jobs/${b.dataset.retryBatch}/retry`,{method:'POST',body:JSON.stringify({scope:'batch'})})));
  document.querySelectorAll('[data-stop-batch]').forEach(b=>b.onclick=()=>runMutation(()=>api(`/api/jobs/${b.dataset.stopBatch}/stop`,{method:'POST'})));
  document.querySelectorAll('[data-toggle-batch]').forEach(b=>b.onclick=()=>runMutation(()=>api(`/api/jobs/${b.dataset.toggleBatch}/${b.dataset.batchEnabled==='true'?'enable':'disable'}`,{method:'POST'})));
  document.querySelectorAll('[data-expand-batch]').forEach(b=>b.onclick=async()=>{const id=Number(b.dataset.expandBatch);if(state.expandedJobId===id){state.expandedJobId=null;render();return;}state.expandedJobId=id;if(!state.jobPhotos[id])state.jobPhotos[id]=await api(`/api/jobs/${id}/photos`);render();});
  document.querySelectorAll('[data-more-batch]').forEach(b=>b.onclick=()=>{const id=Number(b.dataset.moreBatch);state.jobPhotoLimits[id]=(state.jobPhotoLimits[id]||80)+80;render();});
  document.querySelectorAll('[data-toggle-photo]').forEach(b=>b.onclick=()=>runMutation(async()=>{await api(`/api/photos/${b.dataset.togglePhoto}/enabled`,{method:'PATCH',body:JSON.stringify({enabled:b.dataset.photoEnabled==='true'})});state.jobPhotos[b.dataset.jobId]=await api(`/api/jobs/${b.dataset.jobId}/photos`);}));
  document.querySelectorAll('[data-remove-batch]').forEach(b=>b.onclick=()=>{if(confirm('Remove this batch from v2? Database records, crops, and generated previews will be deleted. Source files will not be touched.'))runMutation(async()=>{await api(`/api/jobs/${b.dataset.removeBatch}`,{method:'DELETE'});delete state.jobPhotos[b.dataset.removeBatch];state.expandedJobId=null;});});
  document.querySelectorAll('[data-load-more]').forEach(button=>button.onclick=()=>{state.limits[button.dataset.loadMore]+=60;render();});
  document.querySelectorAll('[data-photo],[data-open-photo]').forEach(button=>button.onclick=async()=>{
    const photoId=button.dataset.photo||button.dataset.openPhoto;
    if(state.tab!=='photos'){state.tab='photos';state.photos=await api('/api/photos');}
    state.previewFace=null;state.photoZoom=1;
    state.selectedPhoto=state.photos.find(photo=>String(photo.id)===String(photoId));
    state.photoFaces=await api(`/api/photos/${photoId}/faces`);render();
  });
  document.querySelectorAll('[data-close-photo]').forEach(button=>button.onclick=()=>{state.selectedPhoto=null;state.photoFaces=[];state.photoZoom=1;render();});
  document.querySelectorAll('[data-disable-photo]').forEach(button=>button.onclick=()=>runMutation(async()=>{await api(`/api/photos/${button.dataset.disablePhoto}/enabled`,{method:'PATCH',body:JSON.stringify({enabled:false})});state.selectedPhoto=null;state.photoFaces=[];state.photos=await api('/api/photos');}));
  document.querySelectorAll('[data-preview-face]').forEach(button=>button.onclick=()=>{state.previewFace=state.review.find(face=>String(face.id)===button.dataset.previewFace);render();});
  document.querySelectorAll('[data-close-preview]').forEach(button=>button.onclick=()=>{state.previewFace=null;render();});
  document.querySelectorAll('[data-clear-person]').forEach(button=>button.onclick=async()=>{state.photoPersonId=null;state.photoPersonLabel='';state.photos=await api('/api/photos');render();});
  document.querySelectorAll('[data-reassign]').forEach(button=>button.onclick=async()=>{
    const choice=prompt('Enter an identity ID, or type a name to create a new identity',button.dataset.currentPerson||'');
    if(!choice)return;
    const body=/^\d+$/.test(choice)?{person_id:Number(choice)}:{create_label:choice};
    await api(`/api/faces/${button.dataset.reassign}/reassign`,{method:'POST',body:JSON.stringify(body)});
    if(state.selectedPhoto)state.photoFaces=await api(`/api/photos/${state.selectedPhoto.id}/faces`);
    await refresh();
  });
  wirePhotoViewer();
}
async function importFolder() { const input=document.createElement('input');input.type='file';input.webkitdirectory=true;input.multiple=true;input.onchange=async()=>{if(!input.files.length)return;const form=new FormData();[...input.files].forEach(f=>form.append('files',f,f.webkitRelativePath||f.name));state.loading=true;render();try{await api('/api/import/upload',{method:'POST',body:form});}catch(e){state.error=e.message;}refresh();};input.click(); }
render(); refresh();
let pollingJobs=false;
setInterval(async()=>{
  if(state.tab!=='jobs'||state.loading||pollingJobs||!state.jobs.some(job=>['queued','running'].includes(job.status)))return;
  pollingJobs=true;
  try {
    const jobs=await api('/api/jobs'); const completed=!jobs.some(job=>['queued','running'].includes(job.status)); state.jobs=jobs; render();
    if(completed)await refresh();
  } catch(error) { state.error=error.message; render(); }
  finally { pollingJobs=false; }
},1800);
