"""Writes the sample custodian files, dated to the last market close.

Every person and account in them is invented. An optional argument names the folder to write to.
"""

import sys
from datetime import timedelta
from pathlib import Path

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen.canvas import Canvas

from wcc.taxdates import previous_trading_day, trade_date

HERE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent
T = previous_trading_day(trade_date())
us = lambda n: (T - timedelta(days=n)).strftime("%m/%d/%Y")  # noqa: E731

(HERE / "positions-lots.csv").write_text(f'''"Unrealized gain/loss by lot for household as of 04:00 PM ET, {us(0)}"
"Prepared for: Eleanor Whitcombe, 1480 Birchwood Lane, Naperville, IL 60540"
"SSN on file: 536-22-8841   Phone: (630) 555-0142   Email: eleanor.whitcombe@example.com"

Account Number,Account Name,Household,Symbol,Description,Quantity,Price,Cost Basis,Date Acquired,Market Value,Notes
4417-8823,Eleanor Whitcombe Individual,Whitcombe Family,NKE,NIKE INC CLASS B,420,$61.20,"$46,830.00",03/14/2022,"$25,704.00",gift from Harold
4417-8823,Eleanor Whitcombe Individual,Whitcombe Family,PFE,PFIZER INC,1100,$25.10,"$48,950.00",08/02/2022,"$27,610.00",
4417-8823,Eleanor Whitcombe Individual,Whitcombe Family,AAPL,APPLE INC,600,$270.00,"$25,200.00",02/11/2019,"$162,000.00",
4417-8823,Eleanor Whitcombe Individual,Whitcombe Family,MSFT,MICROSOFT CORP,240,$480.00,"$31,920.00",06/03/2019,"$115,200.00",
4417-8823,Eleanor Whitcombe Individual,Whitcombe Family,BND,VANGUARD TOTAL BOND MARKET,900,$74.00,"$76,500.00",01/19/2021,"$66,600.00",
4417-8823,Eleanor Whitcombe Individual,Whitcombe Family,Cash & Cash Investments,,,,,,"$88,400.00",
4417-9950,Harold Whitcombe Roth IRA,Whitcombe Family,VTI,VANGUARD TOTAL STOCK MARKET,150,$335.00,"$31,000.00",05/20/2021,"$50,250.00",
4417-9950,Harold Whitcombe Roth IRA,Whitcombe Family,NKE,NIKE INC CLASS B,12,$61.20,"$745.00",{us(12)},"$734.40",dividend reinvestment
4417-9950,Harold Whitcombe Roth IRA,Whitcombe Family,Cash & Cash Investments,,,,,,"$3,150.00",
Account Total,,,,,,,,,"$539,648.40",
''')

(HERE / "activity.csv").write_text(f'''"Transactions for Whitcombe Family accounts from {us(75)} to {us(0)}"

Account Number,Account Name,Trade Date,Action,Symbol,Description,Quantity,Price,Amount,Realized Gain/Loss
4417-9950,Harold Whitcombe Roth IRA,{us(12)},Reinvest Shares,NKE,NIKE INC CLASS B,12,$62.08,"-$745.00",
4417-9950,Harold Whitcombe Roth IRA,{us(12)},Cash Dividend,NKE,NIKE INC CLASS B,,,$745.00,
4417-8823,Eleanor Whitcombe Individual,{us(9)},Sell,VNQ,VANGUARD REAL ESTATE,-80,$89.10,"$7,128.00","($1,412.55)"
4417-8823,Eleanor Whitcombe Individual,{us(50)},Buy,AAPL,APPLE INC,5,$262.00,"-$1,310.00",
''')

c = Canvas(str(HERE / "statement.pdf"), pagesize=letter)
c.setFont("Helvetica-Bold", 14)
c.drawString(54, 740, "Account Statement")
c.setFont("Helvetica", 9)
for i, line in enumerate(["Marcus T. Oyelaran & Denise Oyelaran JTWROS", "77 Harbor View Drive, Mystic, CT 06355",
                          "Account Number: 9034-1177    Joint Brokerage",
                          f"Statement period {us(30)} to {us(0)}"]):
    c.drawString(54, 720 - 13 * i, line)
cols = [(54, "l", "Symbol"), (110, "l", "Description"), (310, "r", "Quantity"), (370, "r", "Price"),
        (440, "r", "Cost Basis"), (500, "r", "Date Acquired"), (565, "r", "Market Value")]
rows = [("INTC", "INTEL CORP", "1,500", "$36.00", "$72,300.00", "04/06/2021", "$54,000.00"),
        ("DIS", "WALT DISNEY CO", "310", "$111.00", "$55,180.00", "03/08/2021", "$34,410.00"),
        ("VOO", "VANGUARD S&P 500 ETF", "220", "$630.00", "$66,000.00", "10/13/2020", "$138,600.00"),
        ("IEFA", "ISHARES CORE MSCI EAFE", "800", "$90.00", "$56,000.00", "10/13/2020", "$72,000.00")]
y = 640


def draw(values, y):
    for (x, side, _), v in zip(cols, values, strict=True):
        (c.drawString if side == "l" else c.drawRightString)(x, y, v)


c.setFont("Helvetica-Bold", 8)
draw([h for _, _, h in cols], y)
c.setFont("Helvetica", 8)
for k, r in enumerate(rows, 1):
    draw(r, y - 14 * k)
c.drawString(110, y - 14 * 5, "Cash & Cash Investments")
c.drawRightString(500, y - 14 * 5, " ")
c.drawString(54, y - 14 * 5, "Cash")
c.drawRightString(565, y - 14 * 5, "$41,250.00")
c.drawString(54, 80, "Questions? Call your advisor, Priya Raman, at 860-555-0199.")
c.save()
