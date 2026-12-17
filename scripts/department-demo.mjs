import postgres from "postgres";
import { hashPassword } from "better-auth/crypto";
import { demoOrg, demoTeams, teamEmail, demosOpen } from "../lib/auth/department-demo.ts";
if (!demosOpen() || !process.env.HALLPASS_PREVIEW_URL) throw Error("Missing demo configuration");
const until = new Date(process.env.HALLPASS_DEMO_UNTIL);
const sql = postgres(process.env.HALLPASS_PREVIEW_URL, { max: 1, prepare: false });
try {
  await sql.begin(async (tx) => {
    await tx`insert into organisations(id,name,slug,brand_name) values(${demoOrg},'HallPass Training','department-demo','HallPass Demo')`;
    const [event] =
      await tx`insert into events(organisation_id,name,code) values(${demoOrg},'Design Exchange','DESIGN') returning id`;
    const [venue] =
      await tx`insert into venues(organisation_id,name,code) values(${demoOrg},'Riverside Exhibition Centre','REC') returning id`;
    const [edition] =
      await tx`insert into editions(event_id,venue_id,name,code,build_start,build_end,open_start,open_end,breakdown_end) values(${event.id},${venue.id},'Design Exchange · Demo','DEMO27',current_date+90,current_date+91,current_date+92,current_date+94,current_date+95) returning id`;
    let order = 0;
    for (const [id, name, role] of demoTeams) {
      const [team] =
        await tx`insert into departments(organisation_id,name,sort_order,signs_off) values(${demoOrg},${name},${order++},false) returning id`;
      const [user] =
        await tx`insert into users(email,full_name,email_verified) values(${teamEmail(id)},${name + " Demo"},true) returning id`;
      await tx`insert into memberships(user_id,organisation_id,role,department_id,manager_scope,edition_ids,access_ends_at) values(${user.id},${demoOrg},${role},${team.id},'department',${[edition.id]},${until})`;
      await tx`insert into auth_account(user_id,account_id,provider_id,password) values(${user.id},${user.id},'credential',${await hashPassword(process.env.HALLPASS_DEMO_KEY)})`;
    }
  });
  console.log("DEMO27 created", demoTeams.length, until.toISOString());
} finally {
  await sql.end();
}
