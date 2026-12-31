import { COUNTRY_BY_ISO } from "./country-codes";
import {
  cleanNationalNumber,
  defaultNameFromEmail,
  isValidInternationalPhone,
  joinInternationalPhone,
  splitInternationalPhone,
  whatsappFollowsPhone,
  withSameWhatsapp,
} from "./form-utils";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export function runFormUtilsAssertions(): void {
  assert(
    whatsappFollowsPhone("", ""),
    "a new member starts with one number for both",
  );
  assert(
    whatsappFollowsPhone("+919000000000", "+919000000000"),
    "equal numbers are one",
  );
  assert(
    !whatsappFollowsPhone("+919000000000", "+919000000001"),
    "a second number is kept",
  );

  const typed = { phone: "+919000000000", whatsapp: "+919000000001" };
  assert(
    withSameWhatsapp(typed, true).whatsapp === typed.phone,
    "ticked saves the phone twice",
  );
  assert(
    withSameWhatsapp(typed, false).whatsapp === typed.whatsapp,
    "unticked keeps both",
  );

  const india = splitInternationalPhone("+919000000000");
  assert(india?.country.iso === "IN", "an Indian number is split into India");
  assert(
    india?.national === "9000000000",
    "the number after the country code is kept",
  );

  const us = splitInternationalPhone("+14155550123");
  assert(us?.country.iso === "US", "+1 shows the first country that uses it");
  assert(us?.national === "4155550123", "the +1 number keeps its area code");

  const puertoRico = splitInternationalPhone("+17875550123");
  assert(
    puertoRico?.country.iso === "PR",
    "the longest matching calling code wins",
  );

  assert(
    splitInternationalPhone("9000000000") === null,
    "a number without + has no country",
  );
  assert(splitInternationalPhone("") === null, "an empty value has no country");
  assert(
    splitInternationalPhone("+0123456789") === null,
    "an unknown code has no country",
  );

  assert(
    splitInternationalPhone("+91 90000-00000")?.national === "9000000000",
    "spaces and dashes in a pasted number are ignored",
  );

  assert(
    cleanNationalNumber("90000 00000") === "9000000000",
    "spaces are dropped",
  );
  assert(
    cleanNationalNumber("(415) 555-0123") === "4155550123",
    "punctuation is dropped",
  );
  assert(
    cleanNationalNumber("07700 900123") === "7700900123",
    "trunk zeros are dropped",
  );
  assert(cleanNationalNumber("abc") === "", "letters are dropped");

  const uk = COUNTRY_BY_ISO.get("GB");
  assert(uk !== undefined, "the United Kingdom is listed");
  assert(
    joinInternationalPhone(uk!, "7700900123") === "+447700900123",
    "country code and number are joined into one international number",
  );
  assert(
    joinInternationalPhone(uk!, "") === "",
    "no number leaves the value empty",
  );

  assert(
    isValidInternationalPhone(joinInternationalPhone(uk!, "7700900123")),
    "a joined number passes the international validation",
  );

  assert(
    defaultNameFromEmail("live.stream@example.org") === "Live Stream",
    "dots split words",
  );
  assert(
    defaultNameFromEmail("ravi_kumar-rao@example.org") === "Ravi Kumar Rao",
    "_ and - too",
  );
  assert(
    defaultNameFromEmail("PAT@Example.org") === "Pat",
    "letters are capitalised, not shouted",
  );
  assert(
    defaultNameFromEmail("sam+setu@example.org") === "Sam",
    "a +tag is not part of the name",
  );
  assert(
    defaultNameFromEmail("..a..@x.org") === "A",
    "stray separators are dropped",
  );
  assert(
    defaultNameFromEmail("rav") === "Rav",
    "a half-typed address still gives a name",
  );
  assert(
    defaultNameFromEmail("") === "" && defaultNameFromEmail("@x.org") === "",
    "nothing, no name",
  );
}
