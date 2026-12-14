// Author: John Grimes

import Foundation
import Testing

@testable import PranaKit

/// The settings page's choices and texts (port of `src/web/pages/SettingsPage.tsx`).
struct SettingsOptionsTests {
    @Test func dueSoonOffersTodayThenOneToSixDaysAndAWeek() {
        #expect(SettingsOptions.dueSoon.map(\.value) == [0, 86_400, 172_800, 259_200, 345_600, 432_000, 518_400, 604_800])
        #expect(
            SettingsOptions.dueSoon.map(\.label) == [
                "Today", "24 hours", "2 days", "3 days", "4 days", "5 days", "6 days", "1 week",
            ])
    }

    @Test func weekdaysAreNumberedFromSundayAsOne() {
        #expect(SettingsOptions.weekdays.first == RuleOption(1, "Sunday"))
        #expect(SettingsOptions.weekdays.last == RuleOption(7, "Saturday"))
        #expect(SettingsOptions.weekdays.count == 7)
    }

    @Test func dateFormatsAreTheFourPatterns() {
        #expect(SettingsOptions.dateFormats.map(\.rawValue) == ["MM/dd/yyyy", "dd/MM/yyyy", "yyyy/MM/dd", "yyyy-MM-dd"])
    }

    @Test func timeZonesAreSortedAndIncludeTheCurrentOneFirstWhenUnknown() {
        let zones = SettingsOptions.timeZones(including: "Australia/Brisbane")
        #expect(zones.contains("Australia/Brisbane"))
        #expect(zones == zones.sorted())
        let odd = SettingsOptions.timeZones(including: "Mars/Olympus")
        #expect(odd.first == "Mars/Olympus")
        #expect(odd.count == zones.count + 1)
    }

    @Test func timesConvertBetweenHHMMAndComponents() {
        #expect(SettingsOptions.hhmm(hour: 9, minute: 5) == "09:05")
        #expect(SettingsOptions.hhmm(hour: 17, minute: 0) == "17:00")
        let date = SettingsOptions.date(fromHHMM: "17:30")
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        #expect(parts.hour == 17 && parts.minute == 30)
        #expect(SettingsOptions.hhmm(from: date) == "17:30")
    }
}
