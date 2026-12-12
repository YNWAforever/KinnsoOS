import Link from 'next/link';
import type { ReactNode } from 'react';
import { capabilities } from '../contracts/capabilities';
import { readPublicPlannerCatalogue } from './localized-information-planner';
import { PublicPlannerForm } from './localized-information-planner-form';
import { contentLanguage, type PublicLanguage } from './public-language';
import copy from './localized-information-copy.json';
import creatorTerms from './localized-information-terms.json';

// The public copy comes from apps/web's reviewed locale dictionaries. The English
// draft is preserved from CreatorTermsView; the other versions are reading translations.
export type LocalizedInformationPath = Exclude<keyof typeof copy.en, 'workspace'>;

type InformationProps = {
  locale: PublicLanguage;
  path: LocalizedInformationPath;
  embedded?: boolean;
  agentEnabled?: boolean;
};

const contactEmail = 'business@kinnso.ai';

export function localizedInformationTitle(locale: PublicLanguage, path: LocalizedInformationPath): string {
  return copy[locale][path].metaTitle;
}

export function localizedInformationDescription(locale: PublicLanguage, path: LocalizedInformationPath): string {
  return path === 'legal/creator-terms' ? copy[locale][path].draftNotice : copy[locale][path].intro;
}

async function PublicPlanner({ locale, agentEnabled }: Pick<InformationProps, 'locale' | 'agentEnabled'>) {
  const catalogue = await readPublicPlannerCatalogue(locale, process.env);
  const showWorkspace = locale !== 'en' && locale !== 'zh-HK'
    && (agentEnabled ?? capabilities(process.env).agent.mode === 'connected');
  return (
    <>
      <PublicPlannerForm locale={locale} labels={copy[locale].agent} catalogue={catalogue} />
      {showWorkspace && <div className="k-actions">
        <WorkspaceLink locale={locale} task="agent">{copy[locale].agent.taskPreview}</WorkspaceLink>
      </div>}
    </>
  );
}

function WorkspaceLink({ locale, task, children }: {
  locale: PublicLanguage;
  task: 'studio' | 'merchant?section=post' | 'agent';
  children: string;
}) {
  const workspaceLocale = locale.startsWith('zh-') ? 'zh-HK' : 'en';
  return (
    <Link className="k-btn primary" prefetch={false} href={`/${workspaceLocale}/${task}`} hrefLang={workspaceLocale}>
      {children}{workspaceLocale !== locale && ` (${copy[locale].workspace.languageName})`}
    </Link>
  );
}

function TermsSections({ sections, heading: Heading }: {
  sections: typeof creatorTerms.en.sections;
  heading: 'h2' | 'h3';
}) {
  return sections.map(({ heading, body }) => {
    const [before, after] = body.split(contactEmail);
    return (
      <section key={heading}>
        <Heading>{heading}</Heading>
        <p>{before}{after !== undefined && <><a className="public-content-link" href={`mailto:${contactEmail}`}>{contactEmail}</a>{after}</>}</p>
      </section>
    );
  });
}

export function LocalizedInformation({ locale, path, embedded = false, agentEnabled }: InformationProps) {
  const page = copy[locale];
  const Heading = embedded ? 'h2' : 'h1';
  const Subheading = embedded ? 'h3' : 'h2';
  const StepHeading = embedded ? 'h4' : 'h3';
  const headingId = `localized-information-${path.replace('/', '-')}`;
  let body: ReactNode;

  switch (path) {
    case 'about': {
      const t = page.about;
      body = (
        <>
          <p>{t.intro}</p>
          <Subheading>{t.missionHeading}</Subheading>
          <p>{t.missionBody}</p>
          <Subheading><Link className="public-content-link" href={`/${locale}/for-creators`}>{t.creatorsHeading}</Link></Subheading>
          <p>{t.creatorsBody}</p>
          <Subheading><Link className="public-content-link" href={`/${locale}/for-business`}>{t.merchantsHeading}</Link></Subheading>
          <p>{t.merchantsBody}</p>
          <Subheading>{t.ctaHeading}</Subheading>
          <p>{t.ctaBody}</p>
          <div className="k-actions"><WorkspaceLink locale={locale} task="studio">{t.ctaButton}</WorkspaceLink></div>
        </>
      );
      break;
    }
    case 'contact': {
      const t = page.contact;
      body = (
        <>
          <p>{t.intro}</p>
          <address aria-label={t.emailLabel}>
            <a className="public-content-link" href={`mailto:${contactEmail}`}>{t.emailCta} · {contactEmail}</a>
          </address>
          <p>{t.responseNote}</p>
        </>
      );
      break;
    }
    case 'for-creators':
    case 'for-business': {
      const t = page[path];
      const isCreator = path === 'for-creators';
      body = (
        <>
          <p>{t.intro}</p>
          <div className="k-actions">
            <WorkspaceLink locale={locale} task={isCreator ? 'studio' : 'merchant?section=post'}>{t.primaryAction}</WorkspaceLink>
            <Link className="k-btn" href={`/${locale}/${isCreator ? 'explore' : 'contact'}`}>{t.secondaryAction}</Link>
          </div>
          <Subheading>{t.howHeading}</Subheading>
          <ol>
            {t.steps.map(step => <li key={step.heading}><StepHeading>{step.heading}</StepHeading><p>{step.body}</p></li>)}
          </ol>
          <Subheading>{t.whyHeading}</Subheading>
          <ul>{t.benefits.map(benefit => <li key={benefit}>{benefit}</li>)}</ul>
          <p className="os-note">{page.workspace.commerceNotice}</p>
          {isCreator && (
            <Link className="public-content-link" href={`/${locale}/legal/creator-terms`}>{page['legal/creator-terms'].title}</Link>
          )}
        </>
      );
      break;
    }
    case 'legal/creator-terms': {
      const t = page[path];
      const translation = locale === 'en' ? null : creatorTerms[locale];
      body = (
        <>
          <p className="os-note">{t.draftNotice}</p>
          {translation && <p>{translation.notice}</p>}
          <TermsSections sections={creatorTerms[locale].sections} heading={Subheading} />
          {translation && (
            <details>
              <summary>{translation.originalLabel}</summary>
              <div lang="en"><TermsSections sections={creatorTerms.en.sections} heading={Subheading} /></div>
            </details>
          )}
          <p><Link className="public-content-link" href={`/${locale}`}>{t.back}</Link></p>
        </>
      );
      break;
    }
    case 'agent':
      body = <PublicPlanner locale={locale} agentEnabled={agentEnabled} />;
      break;
  }

  return (
    <article className={embedded ? 'k-prose' : 'k-page k-prose'} lang={contentLanguage(locale)} aria-labelledby={headingId}>
      <Heading id={headingId}>{page[path].title}</Heading>
      {body}
    </article>
  );
}