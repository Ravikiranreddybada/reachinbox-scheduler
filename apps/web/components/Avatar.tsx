import { initials } from '@/lib/format';

export function Avatar({
  name,
  src,
  size = 38,
  green = false,
}: {
  name: string;
  src?: string | null;
  size?: number;
  green?: boolean;
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  if (src)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className="avatar shrink-0 rounded-full object-cover"
        src={src}
        alt=""
        style={style}
        referrerPolicy="no-referrer"
      />
    );
  return (
    <span
      className={`avatar grid shrink-0 place-items-center rounded-full bg-canvas font-semibold text-ink${green ? ' avatar--green' : ''}`}
      style={style}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}
