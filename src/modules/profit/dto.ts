import { IsNumber, Max, Min } from 'class-validator';

export class SetPurchasePriceDto {
  // What was paid for the whole purchase.
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Type the price that was paid.' },
  )
  @Min(0.01, { message: 'The price must be more than 0.' })
  @Max(999999999999, { message: 'The price is too big.' })
  total_price: number;
}
