// @ts-check
// Forma del estado guardado (categorías, movimientos, recurrentes, activos…) y su normalización.
import { appState } from "./store.js";

export function uuid(){return (crypto&&crypto.randomUUID)?crypto.randomUUID():"id-"+Date.now()+"-"+Math.random().toString(16).slice(2)}
export function defaultState(){return{
  categories:[
    {id:uuid(),type:"Ingreso",name:"Nómina"},{id:uuid(),type:"Ingreso",name:"Otros ingresos"},
    {id:uuid(),type:"Gasto",name:"Vivienda"},{id:uuid(),type:"Gasto",name:"Supermercado"},
    {id:uuid(),type:"Gasto",name:"Restaurantes"},{id:uuid(),type:"Gasto",name:"Transporte"},
    {id:uuid(),type:"Gasto",name:"Ocio"},{id:uuid(),type:"Inversión",name:"Fondos"},
    {id:uuid(),type:"Inversión",name:"Bitcoin"},{id:uuid(),type:"Inversión",name:"Oro"}
  ],movements:[],recurring:[],assets:[],transfers:[],budgets:{},goals:[],
  meta:{lastMovementUpdateAt:null,lastPortfolioUpdateAt:null,lastPricesSyncAt:null,lastPriceFeedUpdateAt:null,lastDataUpdateAt:null,defaultAccountId:null}
}}
export function normalizeState(s){
  const d=defaultState();
  return{
    categories:Array.isArray(s?.categories)?s.categories:d.categories,
    movements:Array.isArray(s?.movements)?s.movements:[],
    recurring:Array.isArray(s?.recurring)?s.recurring:[],
    assets:Array.isArray(s?.assets)?s.assets:[],
    transfers:Array.isArray(s?.transfers)?s.transfers:[],
    budgets:(s?.budgets&&typeof s.budgets==="object"&&!Array.isArray(s.budgets))?s.budgets:{},
    goals:Array.isArray(s?.goals)?s.goals:[],
    meta:{
      lastMovementUpdateAt:s?.meta?.lastMovementUpdateAt||null,
      lastPortfolioUpdateAt:s?.meta?.lastPortfolioUpdateAt||null,
      lastPricesSyncAt:s?.meta?.lastPricesSyncAt||null,
      lastPriceFeedUpdateAt:s?.meta?.lastPriceFeedUpdateAt||null,
      lastDataUpdateAt:s?.meta?.lastDataUpdateAt||null,
      defaultAccountId:s?.meta?.defaultAccountId||null,
      reconcileThreshold:s?.meta?.reconcileThreshold!=null&&Number.isFinite(Number(s.meta.reconcileThreshold))?Number(s.meta.reconcileThreshold):50,
      netWorthHistory:Array.isArray(s?.meta?.netWorthHistory)?s.meta.netWorthHistory:[]
    }
  };
}
export function getCat(id){return appState().categories.find(c=>c.id===id)}
