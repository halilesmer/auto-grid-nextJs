// Tarayıcı depolamasındaki eski `grid-robot-` anahtarlarını `chartfo-` adına bir kez taşır (1225-A1.3, UI-41).
// Bu dosyada 'use client' olmamalı; layout.tsx (Server Component) betiği <head>'e yazar.
// Eski önek kaynakta yalnız burada kalır.

export const LEGACY_STORAGE_PREFIX = 'grid-robot-';
export const STORAGE_PREFIX = 'chartfo-';

/**
 * Depolamayı okuyan her şeyden önce senkron çalışır. Taşır, kopyalamaz: kopya kalsaydı sonradan silinen kayıt
 * (bağlantı, alarm satırları) geri dirilir, API anahtarı iki yerde durur ve büyük kayıtlar kotayı aşardı.
 * Yeni ad doluysa o kazanır. İkisi birden sığmazsa önce eski silinip yeni yazılır; o da olmazsa eski değer geri konur.
 */
export const STORAGE_MIGRATION_SCRIPT = `(function(o,n){["localStorage","sessionStorage"].forEach(function(a){try{var s=window[a],keys=[];for(var i=0;i<s.length;i++){var k=s.key(i);if(k.indexOf(o)===0)keys.push(k)}keys.forEach(function(k){try{var v=s.getItem(k),t=n+k.slice(o.length);if(s.getItem(t)===null){try{s.setItem(t,v)}catch(e){s.removeItem(k);try{s.setItem(t,v)}catch(f){s.setItem(k,v);return}}}s.removeItem(k)}catch(e){}})}catch(e){}})})(${JSON.stringify(LEGACY_STORAGE_PREFIX)},${JSON.stringify(STORAGE_PREFIX)})`;
