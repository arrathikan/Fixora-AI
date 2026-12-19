import { LiveHistory } from "../../components/live-history";
import { Screen, ScreenHeading } from "../../components/ui";

export default function HistoryScreen() {
  return <Screen>
    <ScreenHeading title="Repair History" description="Review live communication sessions associated with your registered devices." />
    <LiveHistory />
  </Screen>;
}
