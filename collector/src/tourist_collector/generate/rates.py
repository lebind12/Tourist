from datetime import date, timedelta


def nightly_rate(base_rate: int, day: date, holidays: set[date]) -> int:
    if day in holidays or day + timedelta(days=1) in holidays:
        percent = 140
    elif day.isoweekday() in (5, 6):
        percent = 120
    else:
        percent = 100
    return (base_rate * percent + 50_000) // 100_000 * 1000
