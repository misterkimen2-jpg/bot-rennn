"use client";

import { createClient as createSupabaseAuthClient } from "@supabase/supabase-js";

type Filter = { column: string; op: string; value: unknown };
type Spec = {
  table: string; operation?: string; selected?: string; values?: any;
  filters?: Filter[]; orders?: {column:string;ascending:boolean}[];
  limit?: number | null; offset?: number | null; singleMode?: "single"|"maybe"|null;
  countMode?: string|null; headOnly?: boolean; conflict?: string[];
};
type Result = { data:any; error:null|{message:string;code?:string}; count?:number|null };
class BrowserQuery implements PromiseLike<Result> {
  private spec: Spec;
  constructor(table:string){this.spec={table,operation:"select",selected:"*",filters:[],orders:[],limit:null,offset:null,singleMode:null,countMode:null,headOnly:false,conflict:[]};}
  select(fields="*",options?:{count?:string;head?:boolean}){this.spec.selected=fields;if(options?.count)this.spec.countMode=options.count;if(options?.head)this.spec.headOnly=true;return this;}
  insert(values:any){this.spec.operation="insert";this.spec.values=values;return this;}
  update(values:any){this.spec.operation="update";this.spec.values=values;return this;}
  upsert(values:any,options?:{onConflict?:string}){this.spec.operation="upsert";this.spec.values=values;this.spec.conflict=String(options?.onConflict||"").split(",").map(x=>x.trim()).filter(Boolean);return this;}
  delete(){this.spec.operation="delete";return this;}
  private filter(column:string,op:string,value:unknown){this.spec.filters!.push({column,op,value});return this;}
  eq(c:string,v:unknown){return this.filter(c,"=",v);}
  neq(c:string,v:unknown){return this.filter(c,"<>",v);}
  gt(c:string,v:unknown){return this.filter(c,">",v);}
  gte(c:string,v:unknown){return this.filter(c,">=",v);}
  lt(c:string,v:unknown){return this.filter(c,"<",v);}
  lte(c:string,v:unknown){return this.filter(c,"<=",v);}
  is(c:string,v:unknown){return this.filter(c,v===null?"IS NULL":"IS",v);}
  not(c:string,op:string,v:unknown){return this.filter(c,op==="is"&&v===null?"IS NOT NULL":"NOT "+op.toUpperCase(),v);}
  in(c:string,v:unknown[]){return this.filter(c,"IN",v);}
  or(v:string){return this.filter("__or__","OR",v);}
  order(c:string,o?:{ascending?:boolean}){this.spec.orders!.push({column:c,ascending:o?.ascending!==false});return this;}
  limit(n:number){this.spec.limit=Math.max(0,Math.floor(n));return this;}
  range(a:number,b:number){this.spec.offset=Math.max(0,Math.floor(a));this.spec.limit=Math.max(0,Math.floor(b)-Math.floor(a)+1);return this;}
  single(){this.spec.singleMode="single";return this;}
  maybeSingle(){this.spec.singleMode="maybe";return this;}
  async execute():Promise<Result>{
    try{
      const {data}=await authClient.auth.getSession();
      const token=data.session?.access_token||"";
      const response=await fetch("/api/db",{method:"POST",headers:{"content-type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({kind:"query",spec:this.spec})});
      const body=await response.json().catch(()=>({}));
      if(!response.ok)return {data:null,error:body.error||{message:"Permintaan database gagal."}};
      return body as Result;
    }catch(error:any){return {data:null,error:{message:error?.message||"Koneksi database gagal."}};}
  }
  then<TResult1=Result,TResult2=never>(onfulfilled?:((value:Result)=>TResult1|PromiseLike<TResult1>)|null,onrejected?:((reason:any)=>TResult2|PromiseLike<TResult2>)|null):Promise<TResult1|TResult2>{return this.execute().then(onfulfilled,onrejected);}
}
let authClient:any;
export function createBrowserClient(url:string,key:string){
  authClient=createSupabaseAuthClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  return {
    auth:authClient.auth,
    from:(table:string)=>new BrowserQuery(table),
    functions:{
      async invoke(name:string,options:{body?:any}={}){
        try{
          const {data}=await authClient.auth.getSession();
          const route=name==="admin-video-gallery"?"/api/admin/video-gallery":null;
          if(!route)return {data:null,error:{message:"Fungsi tidak ditemukan."}};
          const response=await fetch(route,{method:"POST",headers:{"content-type":"application/json",Authorization:"Bearer "+(data.session?.access_token||"")},body:JSON.stringify(options.body||{})});
          const body=await response.json().catch(()=>({}));
          return response.ok?{data:body,error:null}:{data:null,error:{message:body.error||"Permintaan galeri gagal."}};
        }catch(error:any){return {data:null,error:{message:error?.message||"Permintaan galeri gagal."}};}
      }
    },
    async rpc(name:string,args:Record<string,unknown>={}){
      try{
        const {data}=await authClient.auth.getSession();
        const response=await fetch("/api/db",{method:"POST",headers:{"content-type":"application/json",Authorization:"Bearer "+(data.session?.access_token||"")},body:JSON.stringify({kind:"rpc",name,args})});
        const body=await response.json().catch(()=>({}));
        if(!response.ok)return {data:null,error:body.error||{message:"RPC gagal."}};
        return body;
      }catch(error:any){return {data:null,error:{message:error?.message||"RPC gagal."}};}
    }
  };
}
