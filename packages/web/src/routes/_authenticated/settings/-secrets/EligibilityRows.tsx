import { Link } from "@tanstack/react-router";

import {
  RelatedRecordsList,
  type RelatedRecord,
} from "@/components/page/RelatedRecordsSummary";

export function EligibilityRows({
  title,
  items,
}: {
  title: string;
  items: RelatedRecord[];
}) {
  if (!items.length) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {items.length > 10 ? (
        <RelatedRecordsList title={title} items={items} />
      ) : (
        <ul aria-label={title} className="divide-y border-y">
          {items.map((item) => (
            <li key={item.id} className="min-w-0 py-2 text-sm">
              {item.link ? (
                <Link {...item.link} className="break-words hover:underline">
                  {item.label}
                </Link>
              ) : (
                item.label
              )}
              {item.description ? (
                <p className="text-xs text-muted-foreground">
                  {item.description}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
