/** Validate a Deriv sell acknowledgement before a close is reported complete. */
export function normalizeDerivSellReceipt(contractId, response) {
  const requestedId = Number(contractId);
  const sell = response?.sell;
  const receiptId = Number(sell?.transaction_id);
  const returnedContractId = Number(sell?.contract_id);
  const hasSoldFor = sell?.sold_for !== null && sell?.sold_for !== undefined
    && !(typeof sell.sold_for === 'string' && sell.sold_for.trim() === '');
  const soldFor = Number(sell?.sold_for);
  if (!Number.isSafeInteger(requestedId) || requestedId <= 0
      || !Number.isSafeInteger(receiptId) || receiptId <= 0
      || returnedContractId !== requestedId
      || !hasSoldFor || !Number.isFinite(soldFor) || soldFor < 0) {
    throw new Error('Deriv sell failed: missing or mismatched broker receipt');
  }
  const soldTime = Number(sell.sold_time);
  return {
    contract_id: requestedId,
    transaction_id: receiptId,
    sold_for: soldFor,
    sold_at: Number.isFinite(soldTime) && soldTime > 0 ? soldTime * 1000 : Date.now()
  };
}
