export type RankedCustomerMatch = {
  customerId: string;
  matchedBy: string[];
};

export function isIdentifierMatch(reason: string) {
  return /(?:NIC|primary mobile|additional mobile)$/.test(reason);
}

export function customerMatchScore(reasons: readonly string[]) {
  return reasons.reduce((score, reason) => {
    if (reason.endsWith("NIC")) return score + 100;
    if (reason.endsWith("primary mobile")) return score + 90;
    if (reason.endsWith("additional mobile")) return score + 80;
    if (reason.endsWith("customer name")) return score + 20;
    if (reason.endsWith("address")) return score + 10;
    return score;
  }, 0);
}

export function rankCustomerMatches<T extends RankedCustomerMatch>(
  matches: readonly T[],
) {
  return matches
    .map((match, index) => ({ match, index }))
    .sort(
      (a, b) =>
        customerMatchScore(b.match.matchedBy) -
          customerMatchScore(a.match.matchedBy) || a.index - b.index,
    )
    .map(({ match }) => match);
}

export function analyzeIdentifierMatches(
  matches: readonly RankedCustomerMatch[],
) {
  const customerIds = matches
    .filter((match) => match.matchedBy.some(isIdentifierMatch))
    .map((match) => match.customerId);
  const uniqueCustomerIds = [...new Set(customerIds)];

  return {
    hasIdentifierMatch: uniqueCustomerIds.length > 0,
    hasIdentifierConflict: uniqueCustomerIds.length > 1,
  };
}
