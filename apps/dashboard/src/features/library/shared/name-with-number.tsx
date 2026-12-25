/** A book or a member with the number printed on it, each in its own reading direction. */
export function NameWithNumber({ name, number }: { name: string; number: string }) {
  return (
    <div>
      <bdi className="font-medium">{name}</bdi>
      <div className="text-xs text-muted-foreground">
        <bdi>{number}</bdi>
      </div>
    </div>
  );
}
