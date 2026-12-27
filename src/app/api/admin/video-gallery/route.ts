import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { readAdminSession } from "@/lib/admin-session";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:NextRequest){
  try{
    const session=readAdminSession(request);
    if(!session)return NextResponse.json({ok:false,error:"Login admin diperlukan atau sesi sudah kedaluwarsa."},{status:401});
    const db=createClient();
    const profile=await db.from("profiles").select("role,status").eq("id",session.userId).maybeSingle();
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
