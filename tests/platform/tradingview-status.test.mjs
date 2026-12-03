import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountChart,switchChartSymbol,refreshChartTheme,mountCommandTvLayout,tvSymbol} from '../../src/tradingview.js';

function fixture(t){
 t.mock.timers.enable({apis:['setTimeout']});
 const dom=new JSDOM('<div id="chart"></div>');
 const descriptors={document:Object.getOwnPropertyDescriptor(globalThis,'document'),navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator')};
 Object.defineProperty(globalThis,'document',{configurable:true,value:dom.window.document});
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true}});
 t.after(()=>{for(const [key,value] of Object.entries(descriptors)){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}dom.window.close();});
 return {dom,container:dom.window.document.querySelector('#chart')};
}
test('TradingView symbol/timeframe survive refresh; frame load remains UNKNOWN, never authenticated data',async t=>{
 const {dom,container}=fixture(t);
 await mountChart(container,'EUR/USD',{interval:'240'});
 let frame=container.querySelector('iframe');assert.equal(new URL(frame.src).searchParams.get('interval'),'240');assert.equal(frame.dataset.dataState,'CONNECTING');
 frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'UNKNOWN');assert.match(container.textContent,/cross-origin/);
 switchChartSymbol('XAU/USD');frame=container.querySelector('iframe');assert.equal(new URL(frame.src).searchParams.get('interval'),'240');assert.equal(new URL(frame.src).searchParams.get('symbol'),tvSymbol('XAU/USD'));
 refreshChartTheme();assert.equal(new URL(container.querySelector('iframe').src).searchParams.get('interval'),'240');
});
test('no response/error/offline states never claim an unrelated feed works',async t=>{
 const {dom,container}=fixture(t);await mountChart(container,'EUR/USD');
 let frame=container.querySelector('iframe');t.mock.timers.tick(7001);assert.equal(frame.dataset.dataState,'UNAVAILABLE');assert.doesNotMatch(container.textContent,/remain active|keep running/);
 await mountChart(container,'XAU/USD');frame=container.querySelector('iframe');frame.dispatchEvent(new dom.window.Event('error'));assert.equal(frame.dataset.dataState,'ERROR');
 navigator.onLine=false;frame.dispatchEvent(new dom.window.Event('load'));assert.equal(frame.dataset.dataState,'UNAVAILABLE');
});
test('unsupported symbols have no invented chart; pane titles render as text, not HTML',t=>{
 const {container}=fixture(t);
 mountCommandTvLayout(container,{symbol:'<img src=x onerror=alert(1)>',layout:'quad'});
 assert.equal(container.querySelectorAll('img').length,0);assert.equal(container.querySelectorAll('iframe').length,0);assert.match(container.textContent,/unavailable/);
});

test('command chart keeps an honest dark notice when the device is offline, even after iframe load',t=>{
 const {dom,container}=fixture(t);navigator.onLine=false;
 mountCommandTvLayout(container,{symbol:'EUR/USD'});
 const frame=container.querySelector('iframe');frame.dispatchEvent(new dom.window.Event('load'));
 assert.equal(frame.style.opacity,'0');assert.equal(frame.dataset.dataState,'UNAVAILABLE');
 assert.match(container.querySelector('.tv-notice').textContent,/offline/);
});
