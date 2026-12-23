/** The one-off send screens. They keep their own stylesheet, scoped by this class. */
export default function QuickSendLayout({ children }: { children: React.ReactNode }) {
  return <div className="legacy min-w-0">{children}</div>;
}
