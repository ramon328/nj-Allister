import { Home } from "@/features/site/home";
import { loadPageContext } from "@/features/site/page-data";
import { getPageSections } from "@/features/cms/queries";
import { JsonLd } from "@/features/seo/json-ld";
import { faqLd, organizationLd, websiteLd } from "@/features/seo/schema";
import { faqsForLd } from "@/features/seo/faq";

export const revalidate = 300;

export default async function HomePage() {
  const { sections, preview } = await getPageSections("home");
  const ctx = await loadPageContext(sections);
  const showsFaq = sections.some((s) => s.type === "faq") && ctx.faqs.length > 0;
  return (
    <>
      <JsonLd data={[organizationLd(ctx.site), websiteLd(ctx.site), ...(showsFaq ? [faqLd(faqsForLd(ctx.faqs, ctx.vars))] : [])]} />
      <Home sections={sections} ctx={ctx} preview={preview} />
    </>
  );
}
