export function fixtureSetupSql({
  run,
  roles,
  markets,
  destinations,
  articles,
  merchant,
  branches,
  actor,
  email,
  slugs,
}) {
  return `begin;
    ${roles
      .slice(0, 4)
      .map(
        (role) =>
          `update public.creators set status='active',display_name='Walk ${role}',handle='${role}-${run}',public_profile='{}' where id=${actor(role)};`,
      )
      .join('\n')}
    insert into public.kinnso_ops_members(user_id,display_name,status,role) values (${actor('ops')},'Walk Operations','active','admin');
    insert into public.merchant_profiles(id,user_id,slug,company_name,contact_email,status) values ('${merchant}',${actor('merchant')},'walk-${run}','Walk merchant','${email('merchant')}','active');
    ${markets
      .map(
        (
          market,
          i,
        ) => `insert into public.destinations(id,slug,name,status,published_at) values ('${destinations[i]}','${market}','${i ? 'Xinyi' : 'West Kowloon'}','published',now()) on conflict(slug) do nothing;
    insert into public.guides(creator_id,creator_name,creator_handle,slug,title,summary,city,status,published_at) values (${actor('creator1')},'Walk creator1','creator1-${run}','inventory-${market}-${run}','Destination inventory','Local catalogue prerequisite','${i ? 'Xinyi' : 'West Kowloon'}','published',now());
    insert into kinnso_internal.merchant_branches(id,merchant_id,name,active) values ('${branches[i]}','${merchant}','Branch ${market}',true);`,
      )
      .join('\n')}
    ${articles
      .map(
        (
          id,
          i,
        ) => `insert into public.articles(id,legacy_post_id,slug,url,category,published_at) values ('${id}',-${parseInt(id.slice(0, 8) + id.slice(9, 13), 16)},'${slugs[i]}','${slugs[i]}','destination',now());
    insert into public.article_translations(article_id,locale,title,content,summary,validated_at) values ('${id}','${i === 2 || i === 3 ? 'zh-tw' : 'zh-hk'}','Editorial ${slugs[i]}','[]','Local walk rehearsal',now());`,
      )
      .join('\n')}
    commit;`;
}
