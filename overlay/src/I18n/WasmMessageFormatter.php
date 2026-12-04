<?php
declare(strict_types=1);

namespace App\I18n;

use Cake\I18n\FormatterInterface;

/**
 * php-wasm 用の簡易フォーマッタ
 *
 * php-wasm の intl は MessageFormatter を呼ぶと落ちるため、
 * {0} / {name} / {0,number} の置き換えだけを行う。plural・select は other（無ければ先頭）を使う。
 */
class WasmMessageFormatter implements FormatterInterface
{
    public function format(string $locale, string $message, array $tokenValues): string
    {
        if ($message === '' || !str_contains($message, '{')) {
            return $message;
        }
        return $this->replace($message, $tokenValues);
    }

    private function replace(string $message, array $values): string
    {
        $out = '';
        $len = strlen($message);
        for ($i = 0; $i < $len; $i++) {
            $ch = $message[$i];
            if ($ch === "'" && $i + 1 < $len && $message[$i + 1] === "'") {
                $out .= "'";
                $i++;
                continue;
            }
            if ($ch !== '{') {
                $out .= $ch;
                continue;
            }
            // 対応する } を探す（入れ子対応）
            $depth = 0;
            for ($j = $i; $j < $len; $j++) {
                if ($message[$j] === '{') $depth++;
                if ($message[$j] === '}' && --$depth === 0) break;
            }
            $body = substr($message, $i + 1, $j - $i - 1);
            $out .= $this->placeholder($body, $values);
            $i = $j;
        }
        return $out;
    }

    private function placeholder(string $body, array $values): string
    {
        $parts = array_map('trim', explode(',', $body, 3));
        $name = $parts[0];
        $value = $values[$name] ?? null;
        $type = $parts[1] ?? '';
        if (($type === 'plural' || $type === 'select') && isset($parts[2])) {
            preg_match_all('/(=?\w+)\s*\{((?:[^{}]|\{(?2)\})*)\}/u', $parts[2], $m, PREG_SET_ORDER);
            $choice = null;
            foreach ($m as $opt) {
                if ($opt[1] === '=' . $value || $opt[1] === (string)$value) { $choice = $opt[2]; break; }
            }
            if ($choice === null) {
                foreach ($m as $opt) if ($opt[1] === 'other') $choice = $opt[2];
            }
            $choice ??= $m[0][2] ?? '';
            return $this->replace(str_replace('#', (string)$value, $choice), $values);
        }
        if ($value === null) {
            return '{' . $body . '}';
        }
        if ($type === 'number' && is_numeric($value)) {
            return number_format((float)$value, is_float($value + 0) ? 2 : 0);
        }
        return is_scalar($value) || $value instanceof \Stringable ? (string)$value : '';
    }
}
