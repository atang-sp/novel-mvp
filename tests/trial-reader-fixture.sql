-- Run once on a fresh isolated local database only.
begin;
insert into public.invitation_codes(code) values ('S2ANONYMOUSTRIAL000001');
insert into auth.users(id,raw_user_meta_data) values
  ('61213000-0000-4000-8000-000000000002','{"invite_code":"S2ANONYMOUSTRIAL000001"}');
insert into stories(id,user_id,title,premise,is_public,adults_confirmed,consent_confirmed,public_summary,last_memory_sequence,settings)
select '61213000-0000-4000-8000-000000000001',id,'听潮邮局','海边的信',true,true,true,'海边的信',3,
'{"serialState":{"version":1,"pov":"third","protagonist":"林川","characters":[],"facts":[],"timeline":[],"promises":[],"unresolved":[],"chapterPlans":[],"localArc":{"goal":"送信","dueChapter":5},"lastReviewedChapter":3}}'
from auth.users where id='61213000-0000-4000-8000-000000000002';
insert into story_segments(story_id,sequence,title,content,model,withdrawn_at)
values ('61213000-0000-4000-8000-000000000001',1,'落潮时分','风把一封蓝色的信推过门缝。林川弯腰捡起它，信封上没有邮票，只有一枚潮湿的指印。'||E'\n\n'||repeat('小镇的钟敲过六下。窗外，白色的渡船正缓缓驶离堤岸，船上的灯一盏盏亮了起来。'||E'\n\n',11)||'第二封信藏在抽屉里。'||repeat('沿岸的路一直伸向灯塔。',34),'fixture',null),
('61213000-0000-4000-8000-000000000001',2,'隐去','撤回机密','fixture',null),
('61213000-0000-4000-8000-000000000001',3,'回信','等到天亮，林川终于把回信交给了船长。','fixture',null);
update story_segments set withdrawn_at=now(),visibility_version=1
where sequence=2 and story_id='61213000-0000-4000-8000-000000000001';
update stories set last_allocated_sequence=3,is_public=true where id='61213000-0000-4000-8000-000000000001';
commit;
