// Author: John Grimes

import PranaKit
import SwiftUI

/// The last import run, read-only (spec §6). Imports run from the CLI or the API.
struct ImportSection: View {
    let account: AccountSettings

    @Environment(AppStore.self) private var store

    var body: some View {
        Section {
            if !account.importLoaded {
                Text("Loading…").foregroundStyle(.secondary)
            } else if let run = account.lastImport {
                LabeledContent("Last import", value: DateDisplay.formatDateTime(run.importedAt, settings: store.settings))
                    .accessibilityIdentifier("import.time")
                LabeledContent("Source") {
                    Text(run.source).textSelection(.enabled).multilineTextAlignment(.trailing)
                }
                .accessibilityIdentifier("import.source")
                if let version = run.appVersion {
                    LabeledContent("OmniFocus version", value: version)
                }
                ForEach(run.counts.sorted { $0.key < $1.key }, id: \.key) { key, value in
                    LabeledContent(key) { Text("\(value)").monospacedDigit() }
                }
                if !run.warnings.isEmpty {
                    DisclosureGroup {
                        ForEach(Array(run.warnings.enumerated()), id: \.offset) { _, warning in
                            Text(warning).font(.caption).foregroundStyle(.secondary)
                        }
                    } label: {
                        Text("\(run.warnings.count) warnings").foregroundStyle(.orange)
                    }
                    .accessibilityIdentifier("import.warnings")
                }
            } else {
                Text("No import has been run.").foregroundStyle(.secondary)
            }
        } header: {
            Text("Import")
        } footer: {
            Text("Imports replace all data and run from the CLI or the API (prana-bindu import <path|url>).")
        }
    }
}
