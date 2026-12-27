import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/kosting-db";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:NextRequest){
  try{
    const token=(request.headers.get("authorization")||"").replace(/^Bearer\s+/i,"").trim();
    if(!token)return NextResponse.json({ok:false,error:"Login admin diperlukan."},{status:401});
    const db=createClient(process.env.SUPABASE_URL||"",process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY||"");
    const auth=await db.auth.getUser(token);
    if(auth.error||!auth.data.user?.id)return NextResponse.json({ok:false,error:"Sesi admin tidak valid."},{status:401});
    const profile=await db.from("profiles").select("role,status").eq("id",auth.data.user.id).maybeSingle();
    if(profile.error||profile.data?.role!=="admin"||profile.data?.status!=="active")return NextResponse.json({ok:false,error:"Akses khusus admin."},{status:403});
    const body=await request.json();
    const ids=Array.isArray(body?.job_ids)?[...new Set(body.job_ids.map((id:unknown)=>String(id)).filter((id:string)=>/^[0-9a-f-]{36}$/i.test(id)))].slice(0,500):[];
    if(!ids.length)return NextResponse.json({ok:true,items:[]});
    const {data:jobs,error}=await db.from("generation_jobs").select("id,result_url,status,provider").in("id",ids);
    if(error)throw new Error(error.message);
    const items=(jobs||[]).flatMap((job:any)=>{
      if(job.status!=="completed"||!job.result_url)return [];
      try{const url=new URL(String(job.result_url));if(url.protocol!=="https:"||url.username||url.password)return [];return [{job_id:job.id,video_url:url.toString(),source:String(job.provider||"provider_cdn")}];}
      catch{return [];}
    });
    return NextResponse.json({ok:true,items});
  }catch(error:any){
    console.error("[KOSTING_ADMIN_VIDEO_GALLERY]",error);
    return NextResponse.json({ok:false,error:"Gagal menyiapkan video galeri."},{status:500});
  }
}
