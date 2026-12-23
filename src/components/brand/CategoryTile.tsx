import { responsiveImage } from "@/lib/image-size";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

export function CategoryTile({
  slug,
  label,
  image,
  count,
  className,
  priority = false,
}: {
  slug: string;
  label: string;
  image: string | null | undefined;
  count?: number | undefined;
  className?: string;
  priority?: boolean;
}) {
  return (
    <Link
      to="/categories/$slug"
      params={{ slug }}
      className={cn("group block min-w-0 rounded-xl outline-none", className)}
    >
      <span className="block aspect-[4/3] overflow-hidden rounded-xl border border-border bg-sand">
        {image ? (
          <img
            {...responsiveImage(image, "(min-width: 1024px) 20vw, (min-width: 640px) 33vw, 50vw", 400)}
            alt={label}
            width={480}
            height={360}
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            fetchPriority={priority ? "high" : "low"}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
        ) : (
          <span className="flex h-full items-center justify-center px-3 text-center text-sm font-semibold text-navy">
            {label}
          </span>
        )}
      </span>
      <span className="mt-2.5 block truncate text-center text-sm font-semibold text-navy group-hover:text-gold-ink">
        {label}
        {count != null && <span className="ml-1 font-normal text-muted-foreground">({count})</span>}
      </span>
    </Link>
  );
}
