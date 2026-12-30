// The words that say what something is, for matching a request to the catalogue.

const STOPWORDS = new Set([
  "i", "need", "needs", "needed", "want", "wants", "to", "purchase", "buy", "buying",
  "for", "the", "a", "an", "of", "please", "urgent", "urgently", "asap", "some", "more",
  "new", "order", "get", "us", "our", "deliver", "delivered", "delivery", "before",
  "after", "next", "this", "in", "at", "and", "or", "with", "by", "on",
]);

function normalize(word: string): string {
  if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s")) return word.slice(0, -1);
  return word;
}

export function significantWords(text: string): string[] {
  return Array.from(new Set(
    (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
      .filter(w => !/^\d+$/.test(w)) // bare numbers are quantities/model numbers, not product keywords
      .map(normalize)
      .filter(w => w.length > 2 && !STOPWORDS.has(w))
  ));
}
