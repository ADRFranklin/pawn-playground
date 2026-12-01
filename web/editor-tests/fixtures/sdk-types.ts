import {
  embed,
  embedURL,
  open,
  type EmbedInstance,
  type ExecutionEvent,
} from '../../js/ppg-sdk.js';

function notify(event: ExecutionEvent): void {
  if (event.state === 'finished') {
    const outcome: 'success' | 'failed' | 'timeout' = event.outcome;
    console.log(outcome);
  }
}

const instance: EmbedInstance = embed('#example', {
  code: 'main() {}',
  onExecution: notify,
});
const ready: Promise<void> = instance.ready;
const url: string = embedURL({ code: 'main() {}', actions: 'compile' });
const opening: Promise<void> = open({ code: 'main() {}' });
void Promise.all([
  ready,
  opening,
  instance.setSource('main() {}', 'example.pwn'),
  instance.setTheme('dark'),
]);
instance.dispose();
console.log(url);

// @ts-expect-error The API has no remote execution.
instance.run();
// @ts-expect-error Only supported themes are accepted.
instance.setTheme('sepia');
// @ts-expect-error Host lifecycle options do not belong in iframe URLs.
embedURL({ code: '', height: 300 });
