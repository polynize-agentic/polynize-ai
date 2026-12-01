import { getCurrentUser } from '@/lib/console-auth';
import { tryLoadCrm } from '@/lib/crm/records';
import { buildDashboard, formatMoney, todayInSydney } from '@/lib/crm/metrics';
import { buildDomainIndex, companiesForDomain, domainsToAdd } from '@/lib/crm/daily/match';
import { CompanyGrid } from './_ui/CompanyGrid';
import { AddRecord } from './_ui/RecordForm';
import { NotReady } from './_ui/NotReady';
import { companyCards, lookupsFrom } from './_ui/shape';
import s from './crm.module.css';

export const dynamic = 'force-dynamic';

/**
 * COMPANIES, THE LANDING PAGE (D120). AJ: "the landing page displays our target organisations (BDO,
 * PwC, EY, KPMG, etc.) in a grid format." Four numbers on top, then the cards.
 *
 * ?add=domain.com is the "Add to the CRM" link in Pam's daily update (D129): the add-company form opens
 * with the email domains filled in, or, if a teammate already added the company, says where it is.
 */
export default async function CrmHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const data = await tryLoadCrm();
  if (!data) return <NotReady />;
  const adding = domainsToAdd((await searchParams).add);
  const idx = adding.length
    ? buildDomainIndex(
        data.companies.map((c) => ({ id: c.id, name: c.name, website: (c.website as string | null) ?? null, email_domains: (c.email_domains as string | null) ?? null })),
        data.contacts.map((p) => ({ company_id: p.company_id, email: (p.email as string | null) ?? null }))
      )
    : null;
  const already = idx ? [...new Set(adding.flatMap((d) => companiesForDomain(d, idx)))].map((id) => data.companies.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c) : [];
  const dash = buildDashboard({ ...data, today: todayInSydney() });
  const cards = companyCards(data);
  return (
    <>
      <div className={s.head}>
        <div>
          <h1 className={s.h1}>Target companies</h1>
          <p className={s.sub}>Choose a company to open its profile, people, deals and next actions.</p>
        </div>
      </div>
      <div className={s.tiles}>
        <div className={s.tile}>
          <div className={s.tileLabel}>Target accounts</div>
          <div className={s.tileValue}>{dash.targetCompanies}</div>
        </div>
        <div className={s.tile}>
          <div className={s.tileLabel}>Engaged</div>
          <div className={s.tileValue}>{dash.engaged}</div>
        </div>
        <div className={s.tile}>
          <div className={s.tileLabel}>Open deals</div>
          <div className={s.tileValue}>{dash.openDeals}</div>
        </div>
        <div className={s.tile}>
          <div className={s.tileLabel}>Total pipeline</div>
          <div className={`${s.tileValue} ${s.tileValueSmall}`}>{formatMoney(dash.openPipeline)}</div>
        </div>
      </div>
      {adding.length && already.length ? (
        <div className={s.panel}>
          <p className={s.sub}>
            {adding.join(' and ')} is already in the CRM as{' '}
            {already.map((c, i) => (
              <span key={c.id}>
                {i ? ' and ' : ''}
                <a href={`/console/crm/company/${c.id}`}>{c.name}</a>
              </span>
            ))}
            . Pam writes up its meetings from the last two weeks the next weekday morning.
          </p>
        </div>
      ) : null}
      {adding.length && !already.length ? (
        <p className={s.sub}>
          Pam saw a meeting with people from {adding.join(' and ')}. Add the company here and she writes up its meetings from the last two weeks the next weekday morning.
        </p>
      ) : null}
      <div className={s.bar}>
        <AddRecord
          kind="company"
          label="+ Add company"
          title="Add a company"
          submitLabel="Add company"
          lookups={lookupsFrom(data)}
          goTo="/console/crm/company/{id}"
          me={user?.email}
          startOpen={adding.length > 0 && !already.length}
          showMore={adding.length > 0}
          initial={adding.length ? { website: `https://${adding[0]}`, email_domains: adding.join(', ') } : undefined}
        />
      </div>
      <CompanyGrid cards={cards} />
    </>
  );
}
