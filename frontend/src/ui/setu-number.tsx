// A Setu number such as "45" or "45-384", with a small grey "#" in front so it
// does not read as a count.
export function SetuNumber({ value }: { value: string | number }) {
    return (
        <span className="whitespace-nowrap">
            <span className="mr-0.5 text-[1.25em] leading-none text-steel">#</span>
            {value}
        </span>
    );
}
